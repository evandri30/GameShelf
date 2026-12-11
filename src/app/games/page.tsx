import { Suspense } from "react"
import { connection } from "next/server"
import { getGenres, getParentPlatforms, listGames } from "@/lib/rawg"
import { getSession } from "@/auth"
import { getUserShelfIndex, type ShelfIndex } from "@/services/shelf.service"
import { gotyWinners } from "@/constants/gotywinner"
import { FILTER_KEYS, discoverHref, type DiscoverQuery } from "@/constants/discover"
import type { GameResponseProps } from "@/types"
import SearchBar from "@/components/games/SearchBar"
import DiscoverFilters from "@/components/games/DiscoverFilters"
import GameGrind from "@/components/games/GameGrind"
import Pagination from "@/components/games/Pagination"
import GOTYSlider from "@/components/games/GOTYSlider"
import { CardGridSkeleton } from "@/components/Skeletons"

export const metadata = { title: "Discover | GameShelf" }

type PageProps = {
    searchParams: Promise<{ page?: string; search?: string; genre?: string; platform?: string; ordering?: string; year?: string }>
}

async function ResultCount({ results, search }: { results: Promise<GameResponseProps>; search: boolean }) {
    const { count } = await results
    return `${count.toLocaleString("en-US")} ${search ? "results" : "games"}`
}

// The only part that waits on RAWG; the search bar, filters and GOTY banner stream without it
async function DiscoverResults({ results, query, heading, aboveFold }: { results: Promise<GameResponseProps>; query: DiscoverQuery; heading: string; aboveFold: boolean }) {
    const [data, shelfIndex] = await Promise.all([
        results,
        // rawgId -> shelf entry, to badge games the user already has; runs alongside RAWG
        getSession().then((session): Promise<ShelfIndex> | ShelfIndex => session?.user?.id ? getUserShelfIndex(session.user.id) : {}),
    ])

    return (
        <>
            <GameGrind
                games={data.results}
                heading={heading}
                backHref={discoverHref(query)}
                shelfIndex={shelfIndex}
                aboveFold={aboveFold}
            />

            <Pagination
                currentPage={query.page!}
                hasNext={data.next !== null}
                hasPrev={data.previous !== null}
                totalPages={Math.ceil(data.count / 20)}
                query={query}
            />
        </>
    )
}

export default async function GamePage({ searchParams }: PageProps) {
    const params = await searchParams;
    const query: DiscoverQuery = {
        page: Number(params.page) || 1,
        search: params.search || undefined,
        genre: params.genre || undefined,
        platform: params.platform || undefined,
        ordering: params.ordering || undefined,
        year: params.year || undefined,
    }
    const hasFilters = FILTER_KEYS.some((key) => query[key])

    // started now, awaited inside the <Suspense> boundaries below
    const results = listGames(query)
    // a RAWG failure still reaches the boundaries that await it; this only stops Node from calling it unhandled meanwhile
    results.catch(() => {})
    // a failed filter list leaves its dropdown empty instead of breaking the page
    const [genres, platforms] = await Promise.all([getGenres().catch(() => []), getParentPlatforms().catch(() => [])])

    // the year list reads the clock, which Cache Components only allows at request time
    await connection()
    const currentYear = new Date().getUTCFullYear()
    const years = Array.from({ length: currentYear - 1979 }, (_, i) => {
        const year = String(currentYear - i)
        return { value: year, label: year }
    })

    const showGoty = !query.search && !hasFilters && query.page === 1

    const heading = query.search ? `Results for "${query.search}"` : hasFilters ? "Filtered games" : "Popular right now"

    return (
        <div className="mx-auto flex max-w-7xl animate-fade-up flex-col gap-12 px-6 pb-16">
            <SearchBar
                searchQuery={query.search ?? ""}
                count={<Suspense fallback={null}><ResultCount results={results} search={!!query.search} /></Suspense>}
                query={query}
            />

            <DiscoverFilters query={query} genres={genres} platforms={platforms} years={years} />

            {showGoty && <GOTYSlider games={gotyWinners} />}

            <Suspense fallback={<CardGridSkeleton />}>
                <DiscoverResults results={results} query={query} heading={heading} aboveFold={!showGoty} />
            </Suspense>
        </div>
    )
}
