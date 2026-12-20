import { describe, expect, it } from "vitest"
import { CreateShelfSchema, UpdateShelfSchema } from "@/schemas/shelf.schema"

describe("CreateShelfSchema", () => {
    const valid = { rawgId: 3328, slug: "the-witcher-3-wild-hunt" }

    it("accepts a game without a status", () => {
        expect(CreateShelfSchema.safeParse(valid).success).toBe(true)
    })

    it.each(["PLANNED", "PLAYING", "COMPLETED", "DROPPED"])("accepts status %s", (status) => {
        expect(CreateShelfSchema.safeParse({ ...valid, status }).success).toBe(true)
    })

    it.each([0, -1])("rejects rawgId %d", (rawgId) => {
        expect(CreateShelfSchema.safeParse({ ...valid, rawgId }).error?.issues[0].message).toBe("Invalid Game ID")
    })

    it("rejects an empty slug and an unknown status", () => {
        expect(CreateShelfSchema.safeParse({ ...valid, slug: "" }).success).toBe(false)
        expect(CreateShelfSchema.safeParse({ ...valid, status: "WISHLIST" }).success).toBe(false)
    })
})

describe("UpdateShelfSchema", () => {
    it("accepts an empty update", () => {
        expect(UpdateShelfSchema.safeParse({}).success).toBe(true)
    })

    it("rejects an unknown status with a readable message", () => {
        expect(UpdateShelfSchema.safeParse({ status: "DONE" }).error?.issues[0].message).toBe("Invalid Status")
    })

    it.each([0, 3, 5, null])("accepts rating %j", (rating) => {
        expect(UpdateShelfSchema.safeParse({ rating }).success).toBe(true)
    })

    it.each([6, -1, 2.5])("rejects rating %j", (rating) => {
        expect(UpdateShelfSchema.safeParse({ rating }).success).toBe(false)
    })

    it("accepts playtime 0 or null, rejects negatives and fractions", () => {
        expect(UpdateShelfSchema.safeParse({ playtime: 0 }).success).toBe(true)
        expect(UpdateShelfSchema.safeParse({ playtime: null }).success).toBe(true)
        expect(UpdateShelfSchema.safeParse({ playtime: -5 }).error?.issues[0].message).toBe("Playtime cannot be negative")
        expect(UpdateShelfSchema.safeParse({ playtime: 1.5 }).success).toBe(false)
        expect(UpdateShelfSchema.safeParse({ playtime: 99999 }).success).toBe(true)
        expect(UpdateShelfSchema.safeParse({ playtime: 100000 }).error?.issues[0].message).toBe("Playtime is too large")
    })

    it.each(["PC", "PLAYSTATION", "XBOX", "NINTENDO", "MOBILE", null])("accepts platform %j", (platform) => {
        expect(UpdateShelfSchema.safeParse({ platform }).success).toBe(true)
    })

    it("rejects an unknown platform with a readable message", () => {
        expect(UpdateShelfSchema.safeParse({ platform: "SEGA" }).error?.issues[0].message).toBe("Invalid Platform")
    })

    it("caps the caption at 1000 characters", () => {
        expect(UpdateShelfSchema.safeParse({ caption: "x".repeat(1000) }).success).toBe(true)
        expect(UpdateShelfSchema.safeParse({ caption: "x".repeat(1001) }).error?.issues[0].message).toBe("Caption is too long")
    })
})
