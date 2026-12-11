import type { GameDetailProps, GameResponseProps } from "@/types";
import { GameDetailSchema, GameResponseSchema } from "@/schemas/game.schema"
import { cacheLife, cacheTag } from "next/cache"
import dns from "node:dns"
import sanitizeHtml from "sanitize-html"
import { z } from "zod"
import { GAME_ORDERINGS, type DiscoverQuery } from "@/constants/discover"
import { withRawgCache } from "@/lib/rawg-cache"

if (typeof window === 'undefined') {
    dns.setDefaultResultOrder('ipv4first');
}

const BASE_URL = "https://api.rawg.io/api";
const API_KEY = process.env.RAWG_API_KEY;

export class RawgError extends Error {
    constructor(public status: number, path: string) {
        super(`RAWG ${status || "network error"} for ${path}`)
        this.name = "RawgError"
    }
}

// RAWG's origin answers in under a second most of the time but sometimes takes 10s+. A slow answer is
// not retried (a second try is just as slow), so the worst case per call is ~8s; answers already seen
// come from the Postgres cache (rawg-cache.ts) and never wait on this.
const TIMEOUT_MS = 8000
const RETRY_DELAYS_MS = [300]

// RAWG sometimes answers 429/5xx or drops the connection under load, so retry those and give up on the rest
function isRetryable(status: number) {
    return status === 0 || status === 429 || status >= 500
}

// Postgres-cached rawgFetch + parse; 404s throw before anything is stored
function cachedRawg<T>(path: string, params: Record<string, string | number>, parse: (data: unknown) => T): Promise<T> {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
    return withRawgCache(`${path}?${query}`, async () => parse(await rawgFetch(path, params)))
}

async function rawgFetch(path: string, params: Record<string, string | number> = {}): Promise<unknown> {
    const query = new URLSearchParams({ key: API_KEY ?? "" })
    for (const [k, v] of Object.entries(params)) query.set(k, String(v))

    for (let attempt = 0; ; attempt++) {
        let status = 0
        try {
            const res = await fetch(`${BASE_URL}${path}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
            if (res.ok) return await res.json()
            status = res.status
        } catch (error) {
            if (error instanceof Error && error.name === "TimeoutError") throw new RawgError(0, path)
            // network error, status stays 0
        }

        if (!isRetryable(status) || attempt >= RETRY_DELAYS_MS.length) {
            throw new RawgError(status, path)
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
    }
}

export async function listGames(query: DiscoverQuery = {}, pageSize: number = 20): Promise<GameResponseProps> {
    'use cache'
    cacheLife('hours')
    cacheTag('rawg-games')

    const params: Record<string, string | number> = { page: query.page ?? 1, page_size: pageSize }
    if (query.search) params.search = query.search
    if (query.genre) params.genres = query.genre
    if (query.platform) params.parent_platforms = query.platform
    if (query.ordering && GAME_ORDERINGS.some((o) => o.value === query.ordering)) params.ordering = query.ordering
    if (query.year && /^\d{4}$/.test(query.year)) params.dates = `${query.year}-01-01,${query.year}-12-31`

    // RAWG answers 404 for a page past the end (a hand-edited URL or a stale last-page link): show an empty page
    return cachedRawg('/games', params, (data) => GameResponseSchema.parse(data)).catch((err) => {
        if (err instanceof RawgError && err.status === 404) return { count: 0, next: null, previous: null, results: [] }
        throw err
    })
}

const NamedItemsSchema = z.object({ results: z.array(z.object({ id: z.number(), slug: z.string(), name: z.string() })) })

export async function getGenres() {
    'use cache'
    cacheLife('weeks')

    const data = await cachedRawg('/genres', { page_size: 40 }, (d) => NamedItemsSchema.parse(d))
    return data.results.map(({ slug, name }) => ({ value: slug, label: name }))
}

// Families like "PlayStation" or "PC" rather than every console generation
export async function getParentPlatforms() {
    'use cache'
    cacheLife('weeks')

    const data = await cachedRawg('/platforms/lists/parents', {}, (d) => NamedItemsSchema.parse(d))
    return data.results.map(({ id, name }) => ({ value: String(id), label: name }))
}

// null when RAWG has no game with this slug; other failures throw
export async function getGameBySlug(slug: string): Promise<GameDetailProps | null> {
    'use cache'
    cacheLife('days')
    cacheTag('rawg-games', `rawg-game-${slug}`)

    // Errors lose their class crossing the cache boundary, so resolve the 404 in here
    return cachedRawg(`/games/${encodeURIComponent(slug)}`, {}, (data) => {
        const game = GameDetailSchema.parse(data)
        // description is rendered with dangerouslySetInnerHTML, so strip anything unsafe
        return {
            ...game,
            description: sanitizeHtml(game.description, {
                allowedTags: ["p", "br", "strong", "b", "em", "i", "ul", "ol", "li", "h3", "h4", "h5", "h6", "a"],
                allowedAttributes: { a: ["href", "target", "rel"] },
                allowedSchemes: ["http", "https"],
            })
        }
    }).catch((err) => {
        if (err instanceof RawgError && err.status === 404) return null
        throw err
    })
}

// ---- Extra detail-page data (each section streams in on its own) ----
// By slug, not id: the page starts these alongside getGameBySlug instead of waiting for the game first

const ScreenshotsSchema = z.object({
    results: z.array(z.object({ id: z.number(), image: z.url(), width: z.number(), height: z.number() }))
})

export async function getGameScreenshots(slug: string) {
    'use cache'
    cacheLife('days')

    return cachedRawg(`/games/${encodeURIComponent(slug)}/screenshots`, { page_size: 12 }, (data) => ScreenshotsSchema.parse(data).results)
}

const StoreLinksSchema = z.object({
    results: z.array(z.object({ store_id: z.number(), url: z.string() }))
})

// The detail endpoint names the stores but leaves their URLs empty; /stores has the URLs.
// Only http(s) links: they end up in an href.
export async function getGameStoreLinks(slug: string) {
    'use cache'
    cacheLife('days')

    const links = await cachedRawg(`/games/${encodeURIComponent(slug)}/stores`, {}, (data) => StoreLinksSchema.parse(data).results)
    return links.filter((link) => /^https?:\/\//.test(link.url))
}

export async function getGameSeries(slug: string) {
    'use cache'
    cacheLife('days')

    return cachedRawg(`/games/${encodeURIComponent(slug)}/game-series`, { page_size: 6 }, (data) => GameResponseSchema.parse(data).results)
}
