import { beforeEach, describe, expect, it } from "vitest"
import { prisma } from "@/lib/prisma"
import {
    createUserShelf,
    deleteUserShelf,
    editUserShelf,
    getBacklog,
    getDashboardData,
    getPurchasesByMonth,
    getReviewYears,
    getUserShelfIndex,
    getYearInReview,
    reorderUserBacklog,
} from "@/services/shelf.service"
import { makeShelf, makeUser, resetDb } from "../helpers/db"

let userId: string

beforeEach(async () => {
    await resetDb()
    userId = (await makeUser()).id
})

function add(rawgId: number, status?: "PLANNED" | "PLAYING" | "COMPLETED" | "DROPPED") {
    return createUserShelf(userId, rawgId, `Game ${rawgId}`, `game-${rawgId}`, null, status)
}

describe("createUserShelf", () => {
    it("queues planned games at the end of the backlog", async () => {
        const games = [await add(1), await add(2), await add(3)]
        expect(games.map((g) => g.backlogPosition)).toEqual([1, 2, 3])
    })

    it("keeps a game added as PLAYING out of the backlog", async () => {
        const game = await add(1, "PLAYING")
        expect(game.backlogPosition).toBeNull()
    })

    it("refuses the same game twice for one user", async () => {
        await add(1)
        await expect(add(1)).rejects.toMatchObject({ code: "P2002" })
    })

    it("lets two users shelve the same game", async () => {
        const other = await makeUser()
        await add(1)
        await expect(createUserShelf(other.id, 1, "Game 1", "game-1", null)).resolves.toBeTruthy()
    })
})

describe("editUserShelf", () => {
    it("moving to PLAYING leaves the backlog", async () => {
        const game = await add(1)
        const updated = await editUserShelf(game.id, userId, { status: "PLAYING" })

        expect(updated.backlogPosition).toBeNull()
    })

    it("moving back to PLANNED puts the game at the end of the backlog", async () => {
        await add(1)
        await add(2)
        const playing = await add(3, "PLAYING")
        const updated = await editUserShelf(playing.id, userId, { status: "PLANNED" })

        expect(updated.backlogPosition).toBe(3)
    })

    it("saves a hand-entered purchase without touching the status", async () => {
        const game = await add(1, "COMPLETED")
        const updated = await editUserShelf(game.id, userId, { purchasedAt: new Date("2023-03-10"), purchasePrice: 350_000 })

        expect(updated).toMatchObject({ purchasedAt: new Date("2023-03-10"), purchasePrice: 350_000, status: "COMPLETED" })
    })

    it("re-sending the same status keeps the backlog place", async () => {
        const game = await add(1)
        await add(2)
        const updated = await editUserShelf(game.id, userId, { status: "PLANNED", rating: 5 })

        expect(updated.backlogPosition).toBe(1)
        expect(updated.rating).toBe(5)
    })

    it("updates rating, playtime and caption without touching the status", async () => {
        const game = await add(1)
        const updated = await editUserShelf(game.id, userId, { rating: 4, playtime: 120, caption: "Great" })

        expect(updated).toMatchObject({ status: "PLANNED", rating: 4, playtime: 120, caption: "Great", backlogPosition: 1 })
    })

    it("cannot edit another user's game", async () => {
        const other = await makeUser()
        const game = await add(1)

        await expect(editUserShelf(game.id, other.id, { rating: 1 })).rejects.toMatchObject({ code: "P2025" })
        await expect(editUserShelf(game.id, other.id, { status: "DROPPED" })).rejects.toMatchObject({ code: "P2025" })
    })
})

describe("deleteUserShelf", () => {
    it("removes the user's game", async () => {
        const game = await add(1)
        await deleteUserShelf(game.id, userId)
        expect(await prisma.shelf.count()).toBe(0)
    })

    it("cannot remove another user's game", async () => {
        const other = await makeUser()
        const game = await add(1)
        await expect(deleteUserShelf(game.id, other.id)).rejects.toMatchObject({ code: "P2025" })
    })
})

describe("backlog", () => {
    it("lists planned games in queue order", async () => {
        const [a, b, c] = [await add(1), await add(2), await add(3)]
        await add(4, "PLAYING")

        await reorderUserBacklog(userId, [c.id, a.id, b.id])

        expect((await getBacklog(userId)).map((g) => g.id)).toEqual([c.id, a.id, b.id])
    })

    it("ignores ids that are not the user's planned games", async () => {
        const planned = await add(1)
        const playing = await add(2, "PLAYING")
        const other = await makeUser()
        const foreign = await createUserShelf(other.id, 3, "Game 3", "game-3", null)

        await reorderUserBacklog(userId, [playing.id, foreign.id, planned.id])

        expect((await prisma.shelf.findUniqueOrThrow({ where: { id: playing.id } })).backlogPosition).toBeNull()
        expect((await prisma.shelf.findUniqueOrThrow({ where: { id: foreign.id } })).backlogPosition).toBe(1)
        expect((await prisma.shelf.findUniqueOrThrow({ where: { id: planned.id } })).backlogPosition).toBe(3)
    })
})

describe("getUserShelfIndex", () => {
    it("maps rawgId to the shelf entry", async () => {
        const game = await add(42, "PLAYING")
        expect(await getUserShelfIndex(userId)).toEqual({ 42: { id: game.id, status: "PLAYING", slug: "game-42" } })
    })
})

describe("stats", () => {
    const at = (iso: string) => new Date(iso)

    it("getYearInReview counts the games bought that year", async () => {
        await makeShelf(userId, { status: "COMPLETED", rating: 5, playtime: 40, purchasedAt: at("2025-03-10"), purchasePrice: 350_000 })
        await makeShelf(userId, { status: "PLAYING", rating: 3, playtime: 10, purchasedAt: at("2025-03-20"), purchasePrice: 150_000 })
        await makeShelf(userId, { status: "PLANNED", playtime: 5, purchasedAt: at("2025-11-01") })
        // bought another year, or no purchase date: must not count
        await makeShelf(userId, { status: "COMPLETED", rating: 1, playtime: 99, purchasedAt: at("2024-12-31"), purchasePrice: 999_000 })
        await makeShelf(userId, { status: "COMPLETED", rating: 1, purchasePrice: 50_000 })

        const review = await getYearInReview(userId, 2025)

        expect(review.bought).toHaveLength(3)
        expect(review.completed).toBe(1)
        expect(review.spent).toBe(500_000)
        expect(review.hours).toBe(55)
        expect(review.averageRating).toBe(4)
        expect(review.favorites.map((g) => g.rating)).toEqual([5, 3])
        expect(review.months[2].count).toBe(2)
        expect(review.months[10].count).toBe(1)
    })

    it("getYearInReview has no average when nothing is rated", async () => {
        await makeShelf(userId, { purchasedAt: at("2025-05-01") })
        expect((await getYearInReview(userId, 2025)).averageRating).toBeNull()
        expect((await getYearInReview(userId, 2023)).spent).toBe(0)
    })

    it("getReviewYears lists years with purchases, newest first", async () => {
        await makeShelf(userId, { purchasedAt: at("2023-06-01") })
        await makeShelf(userId, { status: "COMPLETED", purchasedAt: at("2025-06-01") })
        await makeShelf(userId, { purchasedAt: at("2025-07-01") })
        await makeShelf(userId, { status: "COMPLETED" })

        expect(await getReviewYears(userId)).toEqual([2025, 2023])
    })

    it("counts a game bought late on New Year's Eve UTC in the user's new year", async () => {
        // 2025-12-31 18:00 UTC is 2026-01-01 01:00 in Jakarta (UTC+7)
        await makeShelf(userId, { purchasedAt: new Date("2025-12-31T18:00:00Z") })

        expect(await getReviewYears(userId)).toEqual([2025])
        expect(await getReviewYears(userId, "Asia/Jakarta")).toEqual([2026])

        const jakarta = await getYearInReview(userId, 2026, "Asia/Jakarta")
        expect(jakarta.bought).toHaveLength(1)
        expect(jakarta.months[0].count).toBe(1)
        expect((await getYearInReview(userId, 2025, "Asia/Jakarta")).bought).toHaveLength(0)
        expect((await getYearInReview(userId, 2025)).months[11].count).toBe(1)
    })

    it("getPurchasesByMonth buckets the last 12 months, oldest first", async () => {
        await makeShelf(userId, { purchasedAt: new Date() })
        await makeShelf(userId, { status: "COMPLETED", purchasedAt: new Date() })
        await makeShelf(userId, { status: "COMPLETED" })

        const buckets = await getPurchasesByMonth(userId)

        expect(buckets).toHaveLength(12)
        expect(buckets.at(-1)).toMatchObject({ month: new Date().getUTCMonth(), count: 2 })
        expect(buckets.slice(0, -1).every((b) => b.count === 0)).toBe(true)
    })

    it("getDashboardData totals the shelf and ignores 0 ratings in the average", async () => {
        await makeShelf(userId, { status: "COMPLETED", rating: 4, playtime: 10, purchasePrice: 350_000 })
        await makeShelf(userId, { status: "PLAYING", rating: 0, playtime: 5, purchasePrice: 0 })
        await makeShelf(userId, { status: "PLANNED", rating: 2 })

        const data = await getDashboardData(userId)

        expect(data?.totalGames).toBe(3)
        expect(data?.totalHours).toBe(15)
        expect(data?.totalSpent).toBe(350_000)
        expect(data?.averageRating).toBe(3)
        expect(data?.ratedGames).toBe(2)
        expect(data?.stats.COMPLETED).toEqual({ count: 1, playtime: 10 })
        // planned and dropped games never show up as top games
        expect(data?.topGames.map((g) => g.status).sort()).toEqual(["COMPLETED", "PLAYING"])
    })

    it("getDashboardData returns null for an unknown user", async () => {
        expect(await getDashboardData("missing")).toBeNull()
    })
})
