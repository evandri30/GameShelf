import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/generated/prisma/client"

// A second cache under 'use cache': that one lives in memory and is gone after every restart and deploy.
// This one is in Postgres, survives both, and keeps serving the last good answer while RAWG is slow or down.
const FRESH_MS = 6 * 60 * 60 * 1000
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000

// The cache only saves time: when it fails in any way (no database during `next build` in Docker, a Prisma
// client generated before this model existed, a dropped connection) the answer comes straight from RAWG
async function safely<T>(what: string, run: () => Promise<T>): Promise<T | null> {
    try {
        return await run()
    } catch (error) {
        console.error(`RAWG cache ${what} failed:`, error)
        return null
    }
}

// one RAWG call per key at a time, however many requests miss together
const inFlight = new Map<string, Promise<unknown>>()

function refresh<T>(key: string, load: () => Promise<T>): Promise<T> {
    const running = inFlight.get(key) as Promise<T> | undefined
    if (running) return running

    const pending = load()
        .then(async (data) => {
            const row = { data: data as Prisma.InputJsonValue, fetchedAt: new Date() }
            // a failed write only costs the next request a RAWG call
            await safely("write", () => prisma.rawgCache.upsert({ where: { key }, create: { key, ...row }, update: row }))
            return data
        })
        .finally(() => inFlight.delete(key))
    inFlight.set(key, pending)
    return pending
}

// `key` identifies the request (path + params) and must never contain the API key
export async function withRawgCache<T>(key: string, load: () => Promise<T>): Promise<T> {
    const row = await safely("read", () => prisma.rawgCache.findUnique({ where: { key } }))

    // now and then, drop answers nobody asked for in a month so the table stays small
    if (Math.random() < 0.01) {
        void safely("prune", () => prisma.rawgCache.deleteMany({ where: { fetchedAt: { lt: new Date(Date.now() - PRUNE_AFTER_MS) } } }))
    }

    if (!row) return refresh(key, load)

    if (Date.now() - row.fetchedAt.getTime() >= FRESH_MS) {
        // shortcut: the refresh is a floating promise; fine on a long-lived next start / Docker server, upgrade to after() if this ever runs serverless
        refresh(key, load).catch((error) => console.error("RAWG refresh failed, serving the stale answer:", error))
    }
    return row.data as T
}
