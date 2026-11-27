import { beforeEach, describe, expect, it, vi } from "vitest"
import { prisma } from "@/lib/prisma"
import { makeUser, resetDb } from "../helpers/db"

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))

// NextAuth needs a running Next server; the route only cares who is asking
vi.mock("@/auth", () => ({ auth }))

const { GET } = await import("@/app/api/avatar/[userId]/route")

const PHOTO = new Uint8Array([1, 2, 3])

async function userWithPhoto(isPublic: boolean) {
    const user = await makeUser({ isPublic })
    await prisma.userAvatar.create({ data: { userId: user.id, data: PHOTO, mimeType: "image/webp" } })
    return user.id
}

function fetchAvatar(userId: string, viewerId: string | null) {
    auth.mockResolvedValue(viewerId ? { user: { id: viewerId } } : null)
    return GET(new Request(`http://localhost/api/avatar/${userId}`), { params: Promise.resolve({ userId }) })
}

beforeEach(async () => {
    await resetDb()
    vi.clearAllMocks()
})

describe("GET /api/avatar/[userId]", () => {
    it("shows a public profile's photo to anyone", async () => {
        const id = await userWithPhoto(true)
        const res = await fetchAvatar(id, null)

        expect(res.status).toBe(200)
        expect(res.headers.get("cache-control")).toContain("public")
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(PHOTO)
    })

    it("hides a private profile's photo from signed-out visitors and other users", async () => {
        const id = await userWithPhoto(false)
        const stranger = (await makeUser()).id

        expect((await fetchAvatar(id, null)).status).toBe(404)
        expect((await fetchAvatar(id, stranger)).status).toBe(404)
    })

    it("shows a private photo to its owner, kept out of shared caches", async () => {
        const id = await userWithPhoto(false)
        const res = await fetchAvatar(id, id)

        expect(res.status).toBe(200)
        expect(res.headers.get("cache-control")).toBe("private, no-cache")
    })

    it("answers 404 for a user without a photo", async () => {
        const id = (await makeUser({ isPublic: true })).id
        expect((await fetchAvatar(id, id)).status).toBe(404)
    })
})
