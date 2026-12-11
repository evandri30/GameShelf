import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { prisma } from "@/lib/prisma"
import { withRawgCache } from "@/lib/rawg-cache"
import { resetDb } from "../helpers/db"

const SEVEN_HOURS_AGO = () => new Date(Date.now() - 7 * 60 * 60 * 1000)

async function storedData(key: string) {
    return (await prisma.rawgCache.findUnique({ where: { key } }))?.data
}

beforeEach(async () => {
    await resetDb()
    // skip the random cleanup of old rows so the table stays predictable
    vi.spyOn(Math, "random").mockReturnValue(0.5)
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe("withRawgCache", () => {
    it("loads and stores on a miss", async () => {
        const load = vi.fn(async () => ({ v: 1 }))

        await expect(withRawgCache("k", load)).resolves.toEqual({ v: 1 })
        expect(load).toHaveBeenCalledTimes(1)
        expect(await storedData("k")).toEqual({ v: 1 })
    })

    it("returns a fresh row without loading", async () => {
        const load = vi.fn(async () => ({ v: 1 }))

        await withRawgCache("k", load)
        await expect(withRawgCache("k", load)).resolves.toEqual({ v: 1 })
        expect(load).toHaveBeenCalledTimes(1)
    })

    it("returns a stale row at once and refreshes it", async () => {
        await prisma.rawgCache.create({ data: { key: "k", data: { v: 1 }, fetchedAt: SEVEN_HOURS_AGO() } })

        await expect(withRawgCache("k", async () => ({ v: 2 }))).resolves.toEqual({ v: 1 })
        await vi.waitFor(async () => expect(await storedData("k")).toEqual({ v: 2 }))
    })

    it("keeps the stale row when the refresh fails", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {})
        await prisma.rawgCache.create({ data: { key: "k", data: { v: 1 }, fetchedAt: SEVEN_HOURS_AGO() } })
        const load = vi.fn(async () => { throw new Error("RAWG down") })

        await expect(withRawgCache("k", load)).resolves.toEqual({ v: 1 })
        await vi.waitFor(() => expect(load).toHaveBeenCalled())
        expect(await storedData("k")).toEqual({ v: 1 })
    })

    it("throws on a miss when the load fails", async () => {
        await expect(withRawgCache("k", async () => { throw new Error("RAWG down") })).rejects.toThrow("RAWG down")
        expect(await storedData("k")).toBeUndefined()
    })

    it("loads once for concurrent misses", async () => {
        const load = vi.fn(async () => ({ v: 1 }))

        const results = await Promise.all([withRawgCache("k", load), withRawgCache("k", load)])
        expect(results).toEqual([{ v: 1 }, { v: 1 }])
        expect(load).toHaveBeenCalledTimes(1)
    })

    it("still loads when the cache cannot be read", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {})
        vi.spyOn(prisma.rawgCache, "findUnique").mockRejectedValue(new Error("db down"))

        await expect(withRawgCache("k", async () => ({ v: 1 }))).resolves.toEqual({ v: 1 })
    })

    // e.g. a Prisma client generated before the RawgCache model existed throws instead of rejecting
    it("still loads when the cache client throws outright", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {})
        vi.spyOn(prisma.rawgCache, "findUnique").mockImplementation(() => { throw new Error("no such model") })
        vi.spyOn(prisma.rawgCache, "upsert").mockImplementation(() => { throw new Error("no such model") })

        await expect(withRawgCache("k", async () => ({ v: 1 }))).resolves.toEqual({ v: 1 })
    })
})
