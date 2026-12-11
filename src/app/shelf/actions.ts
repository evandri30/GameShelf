'use server'

import { refresh, revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { Prisma } from '@/generated/prisma/client'
import { createUserShelf, deleteUserShelf, editUserShelf, reorderUserBacklog } from '@/services/shelf.service'
import { getGameBySlug } from '@/lib/rawg'
import { isRawgMediaUrl } from '@/utils/image'
import { getTimeZone, zonedStartOfDay } from '@/lib/timezone'
import { createUserList, deleteUserList, setListMembership, updateUserList } from '@/services/list.service'
import { CreateShelfSchema, UpdateShelfSchema } from '@/schemas/shelf.schema'
import { BacklogOrderSchema, ListSchema } from '@/schemas/profile.schema'
import type { CreateShelfInput, UpdateShelfInput } from '@/types'

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string }

async function requireUserId() {
    const session = await auth()
    return session?.user?.id ?? null
}

// Shelf data feeds the shelf pages, Discover's "in shelf" badges, the stats and the public profile.
// /games is left out on purpose: revalidatePath also drops every 'use cache' entry rendered under it,
// which would throw away the cached RAWG responses. Its shelf badges are uncached, so refresh() is enough.
function revalidateShelfViews() {
    revalidatePath('/shelf', 'layout')
    revalidatePath('/dashboard', 'layout')
    revalidatePath('/u', 'layout')
    refresh()
}

function isPrismaError(error: unknown, code: string) {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
}

export async function addToShelf(input: CreateShelfInput): Promise<ActionResult<{ id: string }>> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    const result = CreateShelfSchema.safeParse(input)
    if (!result.success) return { ok: false, error: 'Invalid input' }

    const { rawgId, slug, status } = result.data

    // title, slug and cover are shown on public profiles, so take them from RAWG instead of the client
    let game: Awaited<ReturnType<typeof getGameBySlug>>
    try {
        game = await getGameBySlug(slug)
    } catch (error) {
        console.error(error)
        return { ok: false, error: "Couldn't reach the game database, try again" }
    }
    if (!game || game.id !== rawgId) return { ok: false, error: 'Game not found' }
    const cover = game.background_image && isRawgMediaUrl(game.background_image) ? game.background_image : null

    let id: string
    try {
        ({ id } = await createUserShelf(userId, game.id, game.name, game.slug, cover, status))
    } catch (error) {
        if (isPrismaError(error, 'P2002')) return { ok: false, error: 'Game already in shelf' }
        console.error(error)
        return { ok: false, error: 'Failed to add game' }
    }

    revalidateShelfViews()
    return { ok: true, data: { id } }
}

export async function updateShelf(id: string, input: UpdateShelfInput): Promise<ActionResult> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    const result = UpdateShelfSchema.safeParse(input)
    if (!result.success) return { ok: false, error: result.error.issues[0]?.message ?? 'Invalid input' }

    // the purchase date arrives as a calendar day; store local midnight in the viewer's zone so it lands in the right month
    const { purchasedAt, ...rest } = result.data
    const tz = purchasedAt ? await getTimeZone() : 'UTC'
    const toInstant = (day: string | null | undefined) => {
        if (day == null) return day
        const [y, m, d] = day.split('-').map(Number)
        return zonedStartOfDay(y, m - 1, d, tz)
    }
    const update = { ...rest, purchasedAt: toInstant(purchasedAt) }
    if (update.purchasedAt && update.purchasedAt > new Date()) {
        return { ok: false, error: "Date can't be in the future" }
    }

    try {
        await editUserShelf(id, userId, update)
    } catch (error) {
        // P2025: no shelf with this id belonging to the user
        if (isPrismaError(error, 'P2025')) return { ok: false, error: 'Game not found in your shelf' }
        console.error(error)
        return { ok: false, error: 'Failed to update' }
    }

    revalidateShelfViews()
    return { ok: true }
}

export async function removeFromShelf(id: string): Promise<ActionResult> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    try {
        await deleteUserShelf(id, userId)
    } catch (error) {
        if (isPrismaError(error, 'P2025')) return { ok: false, error: 'Game not found in your shelf' }
        console.error(error)
        return { ok: false, error: 'Failed to remove game' }
    }

    revalidateShelfViews()
    return { ok: true }
}

export async function reorderBacklog(ids: string[]): Promise<ActionResult> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    const result = BacklogOrderSchema.safeParse(ids)
    if (!result.success) return { ok: false, error: 'Invalid order' }

    try {
        await reorderUserBacklog(userId, result.data)
    } catch (error) {
        console.error(error)
        return { ok: false, error: 'Failed to save the new order' }
    }

    revalidatePath('/shelf', 'layout')
    return { ok: true }
}

// ---- Lists ----

export async function createList(input: { name: string; description?: string | null }): Promise<ActionResult<{ id: string }>> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    const result = ListSchema.safeParse(input)
    if (!result.success) return { ok: false, error: result.error.issues[0]?.message ?? 'Invalid input' }

    let id: string
    try {
        ({ id } = await createUserList(userId, result.data.name, result.data.description || null))
    } catch (error) {
        console.error(error)
        return { ok: false, error: 'Failed to create the list' }
    }

    revalidateShelfViews()
    return { ok: true, data: { id } }
}

export async function updateList(listId: string, input: { name: string; description?: string | null }): Promise<ActionResult> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    const result = ListSchema.safeParse(input)
    if (!result.success) return { ok: false, error: result.error.issues[0]?.message ?? 'Invalid input' }

    try {
        await updateUserList(userId, listId, { name: result.data.name, description: result.data.description || null })
    } catch (error) {
        if (isPrismaError(error, 'P2025')) return { ok: false, error: 'List not found' }
        console.error(error)
        return { ok: false, error: 'Failed to update the list' }
    }

    revalidateShelfViews()
    return { ok: true }
}

export async function deleteList(listId: string): Promise<ActionResult> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    try {
        await deleteUserList(userId, listId)
    } catch (error) {
        if (isPrismaError(error, 'P2025')) return { ok: false, error: 'List not found' }
        console.error(error)
        return { ok: false, error: 'Failed to delete the list' }
    }

    revalidateShelfViews()
    return { ok: true }
}

export async function toggleListItem(listId: string, shelfId: string, member: boolean): Promise<ActionResult> {
    const userId = await requireUserId()
    if (!userId) return { ok: false, error: 'Please log in first' }

    try {
        if (!(await setListMembership(userId, listId, shelfId, member))) return { ok: false, error: 'List or game not found' }
    } catch (error) {
        console.error(error)
        return { ok: false, error: 'Failed to update the list' }
    }

    revalidateShelfViews()
    return { ok: true }
}
