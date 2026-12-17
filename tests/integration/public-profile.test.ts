import { beforeEach, describe, expect, it, vi } from "vitest"
import { prisma } from "@/lib/prisma"
import { makeShelf, makeUser, resetDb } from "../helpers/db"

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }))

// the pages only ask who is looking
vi.mock("@/auth", () => ({ getSession }))

const { default: ProfilePage } = await import("@/app/u/[username]/page")
const { default: PublicListPage } = await import("@/app/u/[username]/lists/[listId]/page")
const { getPublicProfile } = await import("@/services/user.service")
const { getUserList } = await import("@/services/list.service")

// what notFound() throws
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" }

let ownerId: string
let listId: string

const viewAs = (id: string | null) => getSession.mockResolvedValue(id ? { user: { id } } : null)
const openProfile = () => ProfilePage({ params: Promise.resolve({ username: "evan" }) })
const openList = () => PublicListPage({ params: Promise.resolve({ username: "evan", listId }) })

beforeEach(async () => {
    await resetDb()
    vi.clearAllMocks()
    ownerId = (await makeUser({ username: "evan" })).id
    const game = await makeShelf(ownerId)
    await prisma.shelf.update({ where: { id: game.id }, data: { caption: "my secret note" } })
    listId = (await prisma.shelfList.create({ data: { userId: ownerId, name: "Couch co-op", items: { create: { shelfId: game.id } } } })).id
})

describe("a private profile", () => {
    it.each([["a signed-out visitor", null], ["another user", "someone-else"]])("looks missing to %s", async (_, viewer) => {
        viewAs(viewer)
        await expect(openProfile()).rejects.toMatchObject(NOT_FOUND)
        await expect(openList()).rejects.toMatchObject(NOT_FOUND)
    })

    it("opens for its owner", async () => {
        viewAs(ownerId)
        await expect(openProfile()).resolves.toBeTruthy()
        await expect(openList()).resolves.toBeTruthy()
    })
})

describe("a public profile", () => {
    it("opens for anyone, without the owner's notes", async () => {
        await prisma.user.update({ where: { id: ownerId }, data: { isPublic: true } })
        viewAs(null)

        await expect(openProfile()).resolves.toBeTruthy()
        await expect(openList()).resolves.toBeTruthy()
        // what the two pages render from
        expect(JSON.stringify(await getPublicProfile("evan"))).not.toContain("my secret note")
        expect(JSON.stringify(await getUserList(ownerId, listId))).not.toContain("my secret note")
    })
})
