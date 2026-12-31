/**
 * Holidays and weekends — pure logic.
 *
 * Public holiday / workday-shift data comes from outside (fetched via the kernel's `/api/network/forwardProxy`,
 * see host side); this module only **parses external data into a table** and looks up days.
 * When data is unavailable the table is empty — the calendar degrades to "weekends only" without errors.
 */

export interface HolidayMark {
    /** Holiday name: National Day / Spring Festival… */
    name: string;
    /** `off` = day off, `work` = shifted workday */
    kind: "off" | "work";
}

/** `yyyyMMdd` → mark */
/**
 * Date → mark. **Must allow undefined**: a missing `holidays[day]` means "not a holiday that day";
 * typing it as `Record<string, HolidayMark>` would claim lookups always succeed,
 * turning `holidays[day] ?? null` / `hol ? … : …` into dead branches (caught immediately by ts/strict-boolean-expressions).
 */
export type HolidayMap = Record<string, HolidayMark | undefined>;

/**
 * Parse annual holiday data in the `timor.tech` shape:
 * `{ holiday: { "10-01": { name: "National Day", holiday: true }, "10-11": { name: "National Day", holiday: false } } }`
 */
export function parseHolidayData(year: number, raw: unknown): HolidayMap {
    const out: HolidayMap = {};
    const holiday = (raw != null && typeof raw === "object" ? (raw as Record<string, unknown>).holiday : null);
    if (holiday == null || typeof holiday !== "object") {
        return out;
    }
    for (const [key, val] of Object.entries(holiday as Record<string, unknown>)) {
        const m = /^(\d{2})-(\d{2})$/.exec(key);
        if (!m || val == null || typeof val !== "object") {
            continue;
        }
        const v = val as Record<string, unknown>;
        out[`${year}${m[1]}${m[2]}`] = {
            name: typeof v.name === "string" ? v.name : "",
            // v.holiday is unknown from external JSON; a single truthiness check is enough (no need to wrap in Boolean)
            // eslint-disable-next-line ts/strict-boolean-expressions
            kind: v.holiday ? "off" : "work",
        };
    }
    return out;
}

/** Saturday / Sunday */
export function isWeekend(day: string): boolean {
    if (!/^\d{8}$/.test(day)) {
        return false;
    }
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(4, 6));
    const d = Number(day.slice(6, 8));
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
        return false;
    }
    const w = dt.getDay();
    return w === 0 || w === 6;
}
