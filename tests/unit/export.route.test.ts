import { describe, expect, it, vi } from "vitest"

const { auth, getShelfExport } = vi.hoisted(() => ({ auth: vi.fn(), getShelfExport: vi.fn() }))

// NextAuth needs a running Next server; the route only cares who is asking and what is on the shelf
vi.mock("@/auth", () => ({ auth }))
vi.mock("@/services/shelf.service", () => ({ getShelfExport }))

const { GET } = await import("@/app/api/export/route")

const game = {
    title: "Portal 2", slug: "portal-2", rawgId: 4200, status: "COMPLETED", platform: "PC", rating: 5, playtime: 12, caption: null,
    purchasedAt: null, purchasePrice: null, createdAt: new Date("2026-01-02T03:04:05Z"), updatedAt: new Date("2026-01-02T03:04:05Z"),
}

// the CSV line of one game whose note is `caption`
async function csvLineFor(caption: string) {
    auth.mockResolvedValue({ user: { id: "u1" } })
    getShelfExport.mockResolvedValue([{ ...game, caption }])
    const res = await GET(new Request("http://localhost/api/export?format=csv"))
    return (await res.text()).split("\r\n")[1]
}

describe("GET /api/export", () => {
    it("keeps a spreadsheet from running a note as a formula", async () => {
        expect(await csvLineFor('=HYPERLINK("http://evil.test","x")')).toContain(`,"'=HYPERLINK(""http://evil.test"",""x"")",`)
        expect(await csvLineFor("@SUM(A1)")).toContain(`,"'@SUM(A1)",`)
    })

    it("quotes commas and quotes, and leaves plain text alone", async () => {
        expect(await csvLineFor('he said "hi", twice')).toContain(`,"he said ""hi"", twice",`)
        expect(await csvLineFor("great game")).toBe("Portal 2,portal-2,4200,COMPLETED,PC,5,12,great game,,,2026-01-02T03:04:05.000Z,2026-01-02T03:04:05.000Z")
    })

    it("asks for a login first", async () => {
        auth.mockResolvedValue(null)
        expect((await GET(new Request("http://localhost/api/export"))).status).toBe(401)
    })
})
