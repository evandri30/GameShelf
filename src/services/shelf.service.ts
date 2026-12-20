import { prisma } from '@/lib/prisma'
import type { Platform, ShelfStatus } from '@/generated/prisma/browser'
import { cache } from 'react'
import { zonedParts, zonedStartOfMonth } from '@/lib/timezone'

export async function getUserShelf(userId: string) {
    return await prisma.shelf.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        // only what the shelf grid renders
        select: {
            id: true,
            title: true,
            slug: true,
            status: true,
            backgroundImage: true,
            rating: true,
            playtime: true,
            platform: true,
            updatedAt: true
        }
    })
}

// Everything the user wrote about their games, for the CSV/JSON download
export async function getShelfExport(userId: string) {
    return await prisma.shelf.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
        select: {
            title: true,
            slug: true,
            rawgId: true,
            status: true,
            platform: true,
            rating: true,
            playtime: true,
            caption: true,
            purchasedAt: true,
            purchasePrice: true,
            createdAt: true,
            updatedAt: true
        }
    })
}

export type ShelfIndex = Record<number, { id: string; status: ShelfStatus; slug: string }>

// rawgId -> shelf entry, so Discover can show which games are already on the shelf
export const getUserShelfIndex = cache(async (userId: string): Promise<ShelfIndex> => {
    const rows = await prisma.shelf.findMany({
        where: { userId },
        select: { id: true, rawgId: true, status: true, slug: true }
    })
    return Object.fromEntries(rows.map(({ rawgId, ...rest }) => [rawgId, rest]))
})

export const getUserBySlug = cache(async (userId: string, slug: string) => {
    return await prisma.shelf.findUnique({
        where: {
            userId_slug: {
                userId,
                slug
            }
        }
    })
})

async function nextBacklogPosition(userId: string) {
    const { _max } = await prisma.shelf.aggregate({
        where: { userId, status: 'PLANNED' },
        _max: { backlogPosition: true }
    })
    return (_max.backlogPosition ?? 0) + 1
}

// Backlog order follows the status: only PLANNED games live in the queue
async function backlogFor(userId: string, next: ShelfStatus, current?: ShelfStatus) {
    if (current === next) return {}
    return { backlogPosition: next === 'PLANNED' ? await nextBacklogPosition(userId) : null }
}

export async function createUserShelf(userId: string, rawgId: number, title: string, slug: string, backgroundImage: string | null, status: ShelfStatus = 'PLANNED') {
    return await prisma.shelf.create({
        data: {
            userId,
            rawgId,
            title,
            slug,
            backgroundImage,
            status,
            ...(await backlogFor(userId, status))
        }
    })
}

export type ShelfUpdate = {
    status?: ShelfStatus
    rating?: number | null
    caption?: string | null
    playtime?: number | null
    purchasedAt?: Date | null
    purchasePrice?: number | null
    platform?: Platform | null
}

export async function editUserShelf(id: string, userId: string, update: ShelfUpdate) {
    let backlog = {}

    if (update.status) {
        const current = await prisma.shelf.findUniqueOrThrow({
            where: { id, userId },
            select: { status: true }
        })
        backlog = await backlogFor(userId, update.status, current.status)
    }

    return await prisma.shelf.update({
        where: { id, userId },
        data: { ...update, ...backlog }
    })
}

export async function deleteUserShelf(id: string, userId: string) {
    return await prisma.shelf.delete({
        where: { id, userId }
    })
}

// ---- Backlog ----

export async function getBacklog(userId: string) {
    return await prisma.shelf.findMany({
        where: { userId, status: 'PLANNED' },
        orderBy: [{ backlogPosition: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        select: { id: true, title: true, slug: true, backgroundImage: true, createdAt: true }
    })
}

// ids is the full new order of the user's planned games; one statement instead of one UPDATE per game
export async function reorderUserBacklog(userId: string, ids: string[]) {
    await prisma.$executeRaw`
        UPDATE "Shelf" s SET "backlogPosition" = o.pos
        FROM unnest(${ids}::text[]) WITH ORDINALITY AS o(id, pos)
        WHERE s."id" = o.id AND s."userId" = ${userId} AND s."status" = 'PLANNED'`
}

// ---- Purchases & Year in Review ----

// Games bought per month for the last `months` months (oldest first), for the Stats chart.
// Months follow the viewer's time zone, so a game bought at 2am on the 1st counts for that month.
export async function getPurchasesByMonth(userId: string, tz = 'UTC', months = 12) {
    const now = zonedParts(new Date(), tz)
    const start = zonedStartOfMonth(now.year, now.month - (months - 1), tz)
    const rows = await prisma.shelf.findMany({
        where: { userId, purchasedAt: { gte: start } },
        select: { purchasedAt: true }
    })

    const buckets = Array.from({ length: months }, (_, i) => {
        const d = new Date(Date.UTC(now.year, now.month - (months - 1) + i, 1))
        return { month: d.getUTCMonth(), year: d.getUTCFullYear(), count: 0 }
    })
    for (const { purchasedAt } of rows) {
        const { year, month } = zonedParts(purchasedAt!, tz)
        const bucket = buckets.find((b) => b.year === year && b.month === month)
        if (bucket) bucket.count++
    }
    return buckets
}

// Years with at least one bought game, newest first (for the Year in Review switcher)
export async function getReviewYears(userId: string, tz = 'UTC') {
    const rows = await prisma.shelf.findMany({
        where: { userId, purchasedAt: { not: null } },
        select: { purchasedAt: true }
    })
    return [...new Set(rows.map((r) => zonedParts(r.purchasedAt!, tz).year))].sort((a, b) => b - a)
}

// Everything is counted from the games bought that year
export async function getYearInReview(userId: string, year: number, tz = 'UTC') {
    const from = zonedStartOfMonth(year, 0, tz)
    const to = zonedStartOfMonth(year + 1, 0, tz)

    const [bought, added] = await Promise.all([
        prisma.shelf.findMany({
            where: { userId, purchasedAt: { gte: from, lt: to } },
            orderBy: { purchasedAt: 'asc' },
            select: { id: true, title: true, slug: true, backgroundImage: true, status: true, rating: true, playtime: true, purchasedAt: true, purchasePrice: true }
        }),
        prisma.shelf.count({ where: { userId, createdAt: { gte: from, lt: to } } }),
    ])

    const months = Array.from({ length: 12 }, (_, month) => ({
        month,
        count: bought.filter((g) => zonedParts(g.purchasedAt!, tz).month === month).length,
    }))
    const rated = bought.filter((g) => g.rating)

    return {
        year,
        bought,
        completed: bought.filter((g) => g.status === 'COMPLETED').length,
        added,
        hours: bought.reduce((acc, g) => acc + (g.playtime ?? 0), 0),
        spent: bought.reduce((acc, g) => acc + (g.purchasePrice ?? 0), 0),
        averageRating: rated.length ? rated.reduce((acc, g) => acc + g.rating!, 0) / rated.length : null,
        favorites: [...rated].sort((a, b) => b.rating! - a.rating! || (b.playtime ?? 0) - (a.playtime ?? 0)).slice(0, 3),
        months,
    }
}

// ---- Dashboard ----

// cache(): generateMetadata and the page both ask for the same data in one request
export const getDashboardData = cache(async (userId: string) => {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, image: true, id: true, username: true, isPublic: true }
    })

    if (!user) return null

    const [stats, topGames, totals, rated] = await Promise.all([
        prisma.shelf.groupBy({
            by: ['status'],
            where: { userId },
            _count: { id: true },
            _sum: { playtime: true }
        }),
        prisma.shelf.findMany({
            where: {
                userId,
                status: { notIn: ['PLANNED', 'DROPPED'] },
            },
            orderBy: [
                // Postgres sorts NULL first on DESC; unrated games belong at the bottom
                { rating: { sort: 'desc', nulls: 'last' } },
                { playtime: { sort: 'desc', nulls: 'last' } },
                { createdAt: 'desc' }
            ],
            take: 5,
            select: { id: true, title: true, slug: true, backgroundImage: true, rating: true, playtime: true, status: true }
        }),
        prisma.shelf.aggregate({
            where: { userId },
            _count: { id: true },
            _sum: { playtime: true, purchasePrice: true }
        }),
        // ratings of 0 are legacy "cleared" values, not real scores
        prisma.shelf.aggregate({
            where: { userId, rating: { gt: 0 } },
            _avg: { rating: true },
            _count: { rating: true }
        })
    ])

    return {
        user,
        stats: stats.reduce((acc, curr) => {
            acc[curr.status] = {
                count: curr._count.id,
                playtime: curr._sum.playtime || 0
            }
            return acc
        }, {} as Partial<Record<ShelfStatus, { count: number; playtime: number }>>),
        totalGames: totals._count.id,
        totalHours: totals._sum.playtime ?? 0,
        // private: only the owner's /dashboard renders it, never the public profile
        totalSpent: totals._sum.purchasePrice ?? 0,
        averageRating: rated._avg.rating,
        ratedGames: rated._count.rating,
        topGames
    }
})
