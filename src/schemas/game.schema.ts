import { z } from 'zod';

export const GameSchema = z.object({
    id: z.number(),
    slug: z.string(),
    name: z.string(),
    background_image: z.url().nullable(),
    rating: z.number().min(0).max(5),
    released: z.string().nullable(),
    metacritic: z.number().nullable(),
    esrb_rating: z.object({
        id: z.number(),
        name: z.string(),
        slug: z.string()
    }).nullable(),
    genres: z.array(z.object({
        id: z.number(),
        name: z.string()
    })).nullable().transform(val => val ?? []),
    platforms: z.array(z.object({
        platform: z.object({
            id: z.number(),
            slug: z.string(),
            name: z.string()
        })
    })).nullable().transform(val => val ?? [])
});

export const GameDetailSchema = z.object({
    id: z.number(),
    slug: z.string(),
    name: z.string(),
    description: z.string(),
    background_image: z.url().nullable(),
    rating: z.number(),
    rating_top: z.number(),
    metacritic: z.number().nullable(),
    playtime: z.number(),
    released: z.string().nullable(),
    esrb_rating: z.object({
        id: z.number(),
        name: z.string(),
        slug: z.string()
    }).nullable(),
    genres: z.array(z.object({
        id: z.number(),
        name: z.string(),
        slug: z.string()
    })).nullable().transform(val => val ?? []),
    platforms: z.array(z.object({
        platform: z.object({
            id: z.number(),
            slug: z.string(),
            name: z.string()
        })
    })).nullable().transform(val => val ?? []),
    developers: z.array(z.object({
        id: z.number(),
        name: z.string(),
        slug: z.string()
    })).nullable().transform(val => val ?? []),
    publishers: z.array(z.object({
        id: z.number(),
        name: z.string(),
        slug: z.string()
    })).nullable().transform(val => val ?? []),
    tags: z.array(z.object({
        id: z.number(),
        name: z.string(),
        slug: z.string()
    })).nullable().transform(val => val ?? []),
    // RAWG is community-edited and this ends up in an href: web links only
    website: z.url({ protocol: /^https?$/ }).nullable().catch(null),
    stores: z.array(z.object({
        store: z.object({
            id: z.number(),
            name: z.string(),
            domain: z.string().nullable().catch(null)
        })
    })).nullable().transform(val => val ?? [])
});

// RAWG echoes our API key in its paging links; drop it before the page is cached or logged
const PageLinkSchema = z.string().nullable().transform((link) => {
    if (link === null) return null
    const url = new URL(link)
    url.searchParams.delete("key")
    return url.toString()
})

export const GameResponseSchema = z.object({
    count: z.number(),
    next: PageLinkSchema,
    previous: PageLinkSchema,
    results: z.array(GameSchema)
});