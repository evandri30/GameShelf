import { z } from "zod"
import { PLATFORMS } from "@/constants/platform"

// title and cover are not sent: addToShelf takes them from RAWG
export const CreateShelfSchema = z.object({
    rawgId: z.number().positive("Invalid Game ID"),
    slug: z.string().min(1, "Slug is Required"),
    status: z.enum(["PLANNED", "PLAYING", "COMPLETED", "DROPPED"]).optional()
})

export const UpdateShelfSchema = z.object({
    status: z.enum(["PLANNED", "PLAYING", "COMPLETED", "DROPPED"], {
        error: () => ({
            message: "Invalid Status"
        })
    }).optional(),
    rating: z.number().int().min(0).max(5).nullable().optional(),
    caption: z.string().max(1000, "Caption is too long").optional().nullable(),
    // far above any real playtime, far below what the Int column holds
    playtime: z.number().int().min(0, "Playtime cannot be negative").max(99999, "Playtime is too large").nullable().optional(),
    // calendar day (YYYY-MM-DD) in the viewer's time zone; the action turns it into an instant
    purchasedAt: z.iso.date("Invalid date").nullable().optional(),
    // whole rupiah
    purchasePrice: z.number().int().min(0, "Price cannot be negative").max(100_000_000, "Price is too large").nullable().optional(),
    platform: z.enum(PLATFORMS, { error: () => ({ message: "Invalid Platform" }) }).nullable().optional()
})