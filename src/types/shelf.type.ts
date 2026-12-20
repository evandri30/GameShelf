import { z } from "zod"
import { CreateShelfSchema, UpdateShelfSchema } from "@/schemas/shelf.schema"
import type { Platform, ShelfStatus } from "@/generated/prisma/browser"

export type ShelfProps = {
    id: string;
    title: string;
    slug: string;
    status: ShelfStatus;
    backgroundImage: string | null;
    rating: number | null;
    playtime: number | null;
    platform: Platform | null;
    updatedAt: Date;
}

export type ShelfFDetailProps = ShelfProps & {
    caption: string | null;
    rawgId: number;
    purchasedAt: Date | null;
    purchasePrice: number | null;
    createdAt: Date;
}


export type CreateShelfInput = z.infer<typeof CreateShelfSchema>
export type UpdateShelfInput = z.infer<typeof UpdateShelfSchema>