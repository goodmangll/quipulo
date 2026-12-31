/**
 * Lunar calendar — uses the host's built-in `Intl` Chinese calendar, zero dependencies.
 *
 * Why not a lunar library: `Intl.DateTimeFormat('zh-CN-u-ca-chinese')` is already supported
 * in both Node and browsers (the real-device check produced a label like "Bingwu year, ninth month, day 1"), so adding a lunar library adds a dependency for nothing.
 *
 * Display tradeoff: **the 1st shows the month name (e.g. ninth month / leap sixth month), other days show the day name (e.g. day 2 / day 23)** —
 * exactly the one line that fits in a calendar cell.
 */

export interface LunarInfo {
    /** Lunar month name, e.g. first month / ninth month / leap sixth month */
    month: string;
    /** Lunar day: 1..30 */
    day: number;
    /** Year stem-branch, e.g. Bingwu */
    yearName: string;
    /** The line shown in the cell: day 1 = month name, otherwise = day name */
    label: string;
}

const DAY_NAMES = [
    "", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
    "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
    "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

/** Lunar day number → day name; returns empty string outside 1..30 */
export function lunarDayName(n: number): string {
    return n >= 1 && n <= 30 ? DAY_NAMES[n] : "";
}

let cached: Intl.DateTimeFormat | null | undefined;

/** Get (or cache) the Chinese calendar formatter; returns null if unsupported (caller degrades to not showing) */
function formatter(): Intl.DateTimeFormat | null {
    if (cached !== undefined) {
        return cached;
    }
    try {
        cached = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
            year: "numeric", month: "long", day: "numeric",
        });
    } catch {
        cached = null;
    }
    return cached;
}

/** `yyyyMMdd` → lunar info; returns null for invalid input or unsupported environments */
export function lunarOf(day: string): LunarInfo | null {
    if (!/^\d{8}$/.test(day)) {
        return null;
    }
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(4, 6));
    const d = Number(day.slice(6, 8));
    const dt = new Date(y, m - 1, d);
    // Read-back check to reject nonexistent dates like 20261340
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
        return null;
    }
    const f = formatter();
    if (!f) {
        return null;
    }
    const parts = f.formatToParts(dt);
    const get = (t: string): string => parts.find(p => p.type === t)?.value ?? "";
    const month = get("month");
    const n = Number(get("day"));
    if (!month || !n) {
        return null;
    }
    return {
        month,
        day: n,
        yearName: get("yearName"),
        label: n === 1 ? month : lunarDayName(n),
    };
}
