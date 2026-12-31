/**
 * External calendar data: display prefs · holidays · third-party ICS subscriptions.
 *
 * All three live in the plugin's own storage (`data/storage/petal/<plugin name>/`) with caches:
 *   · `cal-prefs.json`          display prefs (small, fine to read/write each time)
 *   · `cal-holidays-<year>.json` holiday table (30-day cache — official holidays are published once a year)
 *   · `calendars.json`          subscription list
 *   · `cal-ics-<id>.json`        raw ICS text fetched per subscription (6-hour cache)
 *
 * External requests all go through the kernel's `/api/network/forwardProxy` — direct front-end
 * requests are blocked by CORS, while the SiYuan kernel can go out on our behalf (verified on device).
 */

import type { HolidayMap } from "@quipulo/ui/views/holiday";
import type { CalendarDataErrorCode, CalendarSub, CalPrefs, ExternalEvent } from "@quipulo/ui/views/host";
import { callKernel } from "@quipulo/siyuan-client/api/blocks";
import { parseHolidayData } from "@quipulo/ui/views/holiday";
import {
    normalizeCalPrefs,
} from "@quipulo/ui/views/host";
import { expandIcsEvents, parseIcs } from "@quipulo/ui/views/ics";
import { readPluginJson, writePluginJson } from "../api/settings";
/** Default subscription colors, cycled in join order */
const COLORS = ["#3f8ae0", "#e2554f", "#3aa675", "#e8a33d", "#8a5cf5", "#d96aa8"];

const HOLIDAY_TTL_MS = 30 * 24 * 3600 * 1000;
const ICS_TTL_MS = 6 * 3600 * 1000;

const PREFS_FILE = "cal-prefs.json";
const CALENDARS_FILE = "calendars.json";

interface ForwardResult {
    status?: number;
    contentType?: string;
    body?: string;
}

export class CalendarDataError extends Error {
    readonly code: CalendarDataErrorCode;
    constructor(code: CalendarDataErrorCode, message: string) {
        super(message);
        this.name = "CalendarDataError";
        this.code = code;
    }
}

export interface CalendarDataDeps {
    now: () => number;
    /** Fetch text externally (via forwardProxy by default); injectable in tests */
    fetchText: (url: string, timeoutMs?: number) => Promise<string>;
    /** Read JSON from plugin storage; injectable in tests */
    readJson: <T>(name: string, fallback: T) => Promise<T>;
    /** Write JSON to plugin storage; injectable in tests */
    writeJson: (name: string, data: unknown) => Promise<void>;
}

/** Fetch an external URL's body via the SiYuan kernel proxy */
async function proxyFetchText(url: string, timeoutMs = 15000): Promise<string> {
    const res = await callKernel<ForwardResult>("/api/network/forwardProxy", {
        url, method: "GET", timeout: timeoutMs, contentType: "text/plain",
    });
    // callKernel's return type is already non-null ForwardResult; this null check is dead code
    if (typeof res.status === "number" && res.status >= 400) {
        throw new Error(`forwardProxy ${res.status}`);
    }
    return res.body ?? "";
}

export interface CalendarData {
    prefs: () => Promise<CalPrefs>;
    savePrefs: (p: CalPrefs) => Promise<void>;
    calendars: () => Promise<CalendarSub[]>;
    addCalendar: (input: { url: string; name?: string; color?: string; fallbackName?: string }) => Promise<void>;
    removeCalendar: (id: string) => Promise<void>;
    holidays: (year: number) => Promise<HolidayMap>;
    events: (from: string, to: string) => Promise<ExternalEvent[]>;
}

export function createCalendarData(deps: CalendarDataDeps): CalendarData {
    const fetchText = deps.fetchText;
    const readJson = deps.readJson;
    const writeJson = deps.writeJson;

    async function list(): Promise<CalendarSub[]> {
        const raw = await readJson<unknown>(CALENDARS_FILE, []);
        return Array.isArray(raw) ? raw.filter(x => x != null && typeof (x as CalendarSub).url === "string") as CalendarSub[] : [];
    }

    /** Get raw ICS text for a subscription (with 6-hour cache) */
    async function icsText(sub: CalendarSub): Promise<string> {
        const file = `cal-ics-${sub.id}.json`;
        const cached = await readJson<{ at?: number; text?: string } | null>(file, null);
        if (cached && typeof cached.at === "number" && typeof cached.text === "string"
            && deps.now() - cached.at < ICS_TTL_MS) {
            return cached.text;
        }
        const text = await fetchText(sub.url);
        await writeJson(file, { at: deps.now(), text });
        return text;
    }

    return {
        async prefs() {
            return normalizeCalPrefs(await readJson<unknown>(PREFS_FILE, {}));
        },

        async savePrefs(p) {
            await writeJson(PREFS_FILE, normalizeCalPrefs(p));
        },

        calendars: list,

        async addCalendar(input) {
            const url = (input.url ?? "").trim();
            if (!/^https?:\/\/\S+$/i.test(url)) {
                // i18n-exempt: CalendarDataError.message English fallback; UI localizes via code
                throw new CalendarDataError("invalid-url", "Subscription URL must be an http(s) URL");
            }
            const subs = await list();
            if (subs.some(s => s.url === url)) {
                // i18n-exempt: CalendarDataError.message English fallback; UI localizes via code
                throw new CalendarDataError("duplicate-url", "This URL is already subscribed");
            }
            const id = `sub-${deps.now().toString(36)}-${subs.length}`;
            const name = (input.name ?? "").trim() || hostOf(url, input.fallbackName);
            const color = input.color ?? COLORS[subs.length % COLORS.length];
            await writeJson(CALENDARS_FILE, [...subs, { id, url, name, color }]);
        },

        async removeCalendar(id) {
            const subs = await list();
            await writeJson(CALENDARS_FILE, subs.filter(s => s.id !== id));
        },

        async holidays(year) {
            const file = `cal-holidays-${year}.json`;
            const cached = await readJson<{ at?: number; data?: unknown } | null>(file, null);
            if (cached && typeof cached.at === "number" && deps.now() - cached.at < HOLIDAY_TTL_MS) {
                return parseHolidayData(year, cached.data);
            }
            try {
                const text = await fetchText(`https://timor.tech/api/holiday/year/${year}`);
                const data = JSON.parse(text) as unknown;
                await writeJson(file, { at: deps.now(), data });
                return parseHolidayData(year, data);
            } catch {
                // On failure use old cache (even expired), else empty table — calendar degrades to weekends only
                return cached ? parseHolidayData(year, cached.data) : {};
            }
        },

        async events(from, to) {
            const subs = await list();
            const out: ExternalEvent[] = [];
            for (const sub of subs) {
                let text = "";
                try {
                    text = await icsText(sub);
                } catch {
                    continue; // One failing subscription must not break the whole calendar
                }
                const evs = expandIcsEvents(parseIcs(text), from, to);
                evs.forEach((ev, i) => {
                    out.push({
                        id: `${sub.id}:${ev.uid || i}`,
                        calendarId: sub.id,
                        name: ev.summary ?? "",
                        color: sub.color,
                        start: ev.start,
                        end: ev.end,
                        allDay: ev.allDay,
                    });
                });
            }
            return out;
        },
    };
}

/** Derive a subscription name from the URL; on create fallbackName is localized, then treated as user data once stored */
function hostOf(url: string, fallbackName?: string): string {
    try {
        return new URL(url).hostname;
    } catch {
        return (fallbackName ?? "").trim() || "Subscribed calendar"; // i18n-exempt: stable fallback when no name is provided
    }
}

export const defaultCalendarDataDeps: Omit<CalendarDataDeps, "now"> = {
    fetchText: proxyFetchText,
    readJson: readPluginJson,
    writeJson: writePluginJson,
};
