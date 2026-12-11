import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { prisma } from "@/lib/prisma"
import { rateLimit, resetRateLimit } from "@/lib/rate-limit"
import { generateUniqueUsername, verifyLogin } from "@/services/user.service"
import { makeUser, resetDb } from "../helpers/db"

beforeEach(async () => {
    await resetDb()
    // skip the random cleanup of old windows so counts stay predictable
    vi.spyOn(Math, "random").mockReturnValue(0.5)
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe("rateLimit", () => {
    it("allows up to the limit, then blocks", async () => {
        const results = []
        for (let i = 0; i < 4; i++) results.push(await rateLimit("test:key", 3, 60_000))

        expect(results.map((r) => r.ok)).toEqual([true, true, true, false])
        expect(results[3].retryAfterSeconds).toBeGreaterThan(0)
        expect(results[3].retryAfterSeconds).toBeLessThanOrEqual(60)
    })

    it("counts keys separately", async () => {
        await rateLimit("a", 1, 60_000)
        expect((await rateLimit("b", 1, 60_000)).ok).toBe(true)
        expect((await rateLimit("a", 1, 60_000)).ok).toBe(false)
    })

    it("starts a fresh window once the old one ended", async () => {
        await rateLimit("short", 1, 50)
        expect((await rateLimit("short", 1, 50)).ok).toBe(false)

        await new Promise((r) => setTimeout(r, 80))

        expect((await rateLimit("short", 1, 50)).ok).toBe(true)
        expect((await prisma.rateLimit.findUniqueOrThrow({ where: { key: "short" } })).count).toBe(1)
    })

    it("resetRateLimit clears the counter", async () => {
        await rateLimit("login:email:x", 1, 60_000)
        await resetRateLimit("login:email:x")
        expect((await rateLimit("login:email:x", 1, 60_000)).ok).toBe(true)
    })

    it("holds under concurrent hits", async () => {
        const results = await Promise.all(Array.from({ length: 10 }, () => rateLimit("burst", 5, 60_000)))
        expect(results.filter((r) => r.ok)).toHaveLength(5)
    })
})

describe("generateUniqueUsername", () => {
    it("uses the base when it is free", async () => {
        expect(await generateUniqueUsername("Evan Ridho")).toBe("evanridho")
    })

    it("adds a numeric suffix when the base is taken", async () => {
        await makeUser({ username: "evanridho" })
        expect(await generateUniqueUsername("Evan Ridho")).toMatch(/^evanridho-\d{4}$/)
    })
})

describe("verifyLogin", () => {
    const from = (ip: string) => new Headers({ "x-forwarded-for": ip })
    const right = { email: "evan@test.dev", password: "Secret123" }
    const wrong = { ...right, password: "Wrong1234" }

    beforeEach(async () => {
        vi.spyOn(console, "error").mockImplementation(() => {})
        await makeUser(right)
    })

    it("logs in whatever the email's letter case", async () => {
        expect(await verifyLogin({ ...right, email: "Evan@TEST.dev" }, from("10.0.0.1"))).toMatchObject({ email: "evan@test.dev" })
    })

    it("refuses a wrong password, and after 5 tries even the right one from that network", async () => {
        for (let i = 0; i < 5; i++) expect(await verifyLogin(wrong, from("10.0.0.1"))).toBeNull()
        expect(await verifyLogin(right, from("10.0.0.1"))).toBe("rate_limited")
        // the owner on another network is not locked out
        expect(await verifyLogin(right, from("10.0.0.2"))).toMatchObject({ email: "evan@test.dev" })
    })

    it("clears the account's failed tries after a good login", async () => {
        for (let i = 0; i < 4; i++) await verifyLogin(wrong, from("10.0.0.1"))
        expect(await verifyLogin(right, from("10.0.0.1"))).toMatchObject({ email: "evan@test.dev" })
        for (let i = 0; i < 5; i++) expect(await verifyLogin(wrong, from("10.0.0.1"))).toBeNull()
    })
})
