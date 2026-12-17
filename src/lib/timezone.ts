import { cookies } from "next/headers"

// Set by components/TimeZoneCookie.tsx from the browser's Intl settings
export const TIME_ZONE_COOKIE = "tz"

// The zone's standard spelling, or UTC for junk. Intl takes any letter case ("aSiA/jAkArTa") and
// partsIn keeps one formatter per name, so only standard names may reach it
export function canonicalTimeZone(tz: string | undefined) {
    try {
        return tz ? new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone : "UTC"
    } catch {
        return "UTC"
    }
}

// The viewer's IANA zone, e.g. "Asia/Jakarta"; UTC until the browser has reported it
export async function getTimeZone() {
    return canonicalTimeZone((await cookies()).get(TIME_ZONE_COOKIE)?.value)
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function partsIn(date: Date, tz: string) {
    let format = formatters.get(tz)
    if (!format) {
        format = new Intl.DateTimeFormat("en-US", {
            timeZone: tz, hourCycle: "h23",
            year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
        })
        formatters.set(tz, format)
    }
    const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, Number(p.value)]))
    return parts as Record<"year" | "month" | "day" | "hour" | "minute" | "second", number>
}

// Calendar year and month (0-11) of an instant as seen in `tz`
export function zonedParts(date: Date, tz: string) {
    const { year, month } = partsIn(date, tz)
    return { year, month: month - 1 }
}

// The UTC instant of local midnight on the 1st of a month in `tz`; month may run past 0-11
export function zonedStartOfMonth(year: number, month: number, tz: string) {
    return zonedStartOfDay(year, month, 1, tz)
}

// The UTC instant of local midnight on a calendar day in `tz` (month 0-11)
export function zonedStartOfDay(year: number, month: number, day: number, tz: string) {
    const wall = Date.UTC(year, month, day)
    // how far the zone's wall clock is ahead of UTC at an instant
    const offsetAt = (instant: number) => {
        const p = partsIn(new Date(instant), tz)
        return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instant
    }
    // measured again at the first answer: on the day summer time starts east of UTC (Sydney, Auckland)
    // the offset at UTC midnight is not the one at local midnight
    return new Date(wall - offsetAt(wall - offsetAt(wall)))
}
