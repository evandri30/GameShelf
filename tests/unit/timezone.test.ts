import { describe, expect, it } from "vitest"
import { canonicalTimeZone, zonedParts, zonedStartOfDay, zonedStartOfMonth } from "@/lib/timezone"

describe("zonedParts", () => {
    it("reads the calendar month in the given zone", () => {
        const instant = new Date("2025-12-31T18:00:00Z")
        expect(zonedParts(instant, "UTC")).toEqual({ year: 2025, month: 11 })
        expect(zonedParts(instant, "Asia/Jakarta")).toEqual({ year: 2026, month: 0 })
        expect(zonedParts(new Date("2026-01-01T03:00:00Z"), "America/New_York")).toEqual({ year: 2025, month: 11 })
    })
})

describe("zonedStartOfMonth", () => {
    it("is local midnight on the 1st", () => {
        expect(zonedStartOfMonth(2026, 0, "Asia/Jakarta").toISOString()).toBe("2025-12-31T17:00:00.000Z")
        expect(zonedStartOfMonth(2026, 0, "UTC").toISOString()).toBe("2026-01-01T00:00:00.000Z")
        expect(zonedStartOfMonth(2026, 6, "America/New_York").toISOString()).toBe("2026-07-01T04:00:00.000Z")
    })

    it("rolls months past either end of the year", () => {
        expect(zonedStartOfMonth(2026, -1, "UTC").toISOString()).toBe("2025-12-01T00:00:00.000Z")
        expect(zonedStartOfMonth(2025, 12, "UTC").toISOString()).toBe("2026-01-01T00:00:00.000Z")
    })
})

describe("zonedStartOfDay", () => {
    it("is local midnight on that day", () => {
        expect(zonedStartOfDay(2025, 2, 1, "Asia/Jakarta").toISOString()).toBe("2025-02-28T17:00:00.000Z")
        expect(zonedStartOfDay(2025, 2, 10, "America/New_York").toISOString()).toBe("2025-03-10T04:00:00.000Z")
    })

    it("lands on the right day when summer time starts that morning", () => {
        // clocks go forward at 2am, after local midnight but before UTC midnight
        expect(zonedStartOfDay(2026, 9, 4, "Australia/Sydney").toISOString()).toBe("2026-10-03T14:00:00.000Z")
        expect(zonedStartOfDay(2026, 8, 27, "Pacific/Auckland").toISOString()).toBe("2026-09-26T12:00:00.000Z")
        // and when it ends
        expect(zonedStartOfDay(2026, 3, 5, "Australia/Sydney").toISOString()).toBe("2026-04-04T13:00:00.000Z")
        expect(zonedStartOfDay(2026, 2, 29, "Europe/Berlin").toISOString()).toBe("2026-03-28T23:00:00.000Z")
    })
})

describe("canonicalTimeZone", () => {
    it("keeps IANA zones and turns junk or nothing into UTC", () => {
        expect(canonicalTimeZone("Asia/Jakarta")).toBe("Asia/Jakarta")
        expect(canonicalTimeZone("Mars/Olympus")).toBe("UTC")
        expect(canonicalTimeZone(undefined)).toBe("UTC")
    })

    // Regression: every spelling of a zone used to keep its own formatter in memory, forever
    it("gives one spelling whatever the letter case", () => {
        expect(canonicalTimeZone("aSiA/jAkArTa")).toBe("Asia/Jakarta")
        expect(canonicalTimeZone("etc/gmt+5")).toBe("Etc/GMT+5")
    })
})
