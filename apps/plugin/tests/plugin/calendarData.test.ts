import { describe, expect, it, vi } from "vitest";
import { createCalendarData } from "../../src/plugin/calendarData";

/** In-memory storage + scriptable fetched text */
function makeDeps(opts: { fetch?: (url: string) => Promise<string>; now?: () => number } = {}) {
    const files = new Map<string, unknown>();
    let clock = opts.now ?? (() => 1000);
    const fetchText = vi.fn(opts.fetch ?? (async () => ""));
    const data = createCalendarData({
        now: () => clock(),
        fetchText,
        readJson: async <T>(name: string, fallback: T) => (files.has(name) ? (files.get(name) as T) : fallback),
        writeJson: async (name, v) => { files.set(name, v); },
    });
    return { data, files, fetchText, setNow: (n: number) => { clock = () => n; } };
}

const ICS = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT", "UID:e1", "DTSTART;VALUE=DATE:20261010", "SUMMARY:Company annual party", "END:VEVENT",
    "BEGIN:VEVENT", "UID:e2", "DTSTART;TZID=Asia/Shanghai:20261015T140000", "DTEND;TZID=Asia/Shanghai:20261015T150000", "SUMMARY:Review meeting", "END:VEVENT",
    "END:VCALENDAR",
].join("\r\n");

describe("display prefs", () => {
    it("defaults + normalized after save", async () => {
        const { data } = makeDeps();
        const def = await data.prefs();
        expect(def).toMatchObject({ view: "week", weekStart: 1, showDone: false });
        await data.savePrefs({ ...def, view: "week", weekStart: 0, showDone: true });
        const got = await data.prefs();
        expect(got).toMatchObject({ view: "week", weekStart: 0, showDone: true });
    });
    it("bad values normalize to defaults", async () => {
        const { data, files } = makeDeps();
        files.set("cal-prefs.json", { view: "nope", weekStart: 9, showDone: "x" });
        expect(await data.prefs()).toMatchObject({ view: "week", weekStart: 1, showDone: false });
    });
});

describe("add/remove subscriptions", () => {
    it("validates URL, dedups, auto-assigns colors", async () => {
        const { data } = makeDeps();
        await expect(data.addCalendar({ url: "ftp://x" })).rejects.toThrow();
        await data.addCalendar({ url: "https://a.test/c.ics", name: "Work calendar" });
        await expect(data.addCalendar({ url: "https://a.test/c.ics" })).rejects.toMatchObject({ code: "duplicate-url" });
        await data.addCalendar({ url: "https://b.test/c.ics" });
        const subs = await data.calendars();
        expect(subs.map(s => s.name)).toEqual(["Work calendar", "b.test"]);
        expect(new Set(subs.map(s => s.color)).size).toBe(2);
        await data.removeCalendar(subs[0].id);
        expect((await data.calendars()).map(s => s.url)).toEqual(["https://b.test/c.ics"]);
    });
});

describe("holidays", () => {
    it("fetches and caches on first call; second call doesn't hit the network", async () => {
        const { data, fetchText } = makeDeps({
            fetch: async () => JSON.stringify({ holiday: { "10-01": { holiday: true, name: "National Day" } } }),
        });
        const m1 = await data.holidays(2026);
        expect(m1["20261001"]).toEqual({ name: "National Day", kind: "off" });
        expect(fetchText).toHaveBeenCalledTimes(1);
        await data.holidays(2026);
        expect(fetchText).toHaveBeenCalledTimes(1);
    });
    it("falls back to old cache on fetch failure (even if expired)", async () => {
        const { data, fetchText, setNow } = makeDeps({
            fetch: async () => JSON.stringify({ holiday: { "01-01": { holiday: true, name: "New Year's Day" } } }),
        });
        await data.holidays(2026); // build cache
        // Time passes, cache expires; network also drops
        setNow(1000 + 400 * 24 * 3600 * 1000);
        fetchText.mockImplementation(async () => { throw new Error("network down"); });
        const stale = await data.holidays(2026);
        expect(stale["20260101"]).toEqual({ name: "New Year's Day", kind: "off" });
    });
    it("never fails: unavailable means empty table", async () => {
        const { data } = makeDeps({ fetch: async () => { throw new Error("x"); } });
        expect(await data.holidays(2030)).toEqual({});
    });
});

describe("subscription events", () => {
    it("parses ICS, filters by range, carries color", async () => {
        const { data } = makeDeps({ fetch: async () => ICS });
        await data.addCalendar({ url: "https://a.test/c.ics", name: "Work", color: "#123456" });
        const evs = await data.events("20261009", "20261011");
        expect(evs).toHaveLength(1);
        expect(evs[0]).toMatchObject({ name: "Company annual party", color: "#123456", allDay: true });
    });
    it("events outside the range are filtered out", async () => {
        const { data } = makeDeps({ fetch: async () => ICS });
        await data.addCalendar({ url: "https://a.test/c.ics" });
        expect(await data.events("20261011", "20261014")).toEqual([]);
    });
    it("one failing subscription doesn't affect others", async () => {
        const { data } = makeDeps({
            fetch: async (url) => {
                if (url.includes("bad")) {
                    throw new Error("boom");
                }
                return ICS;
            },
        });
        await data.addCalendar({ url: "https://bad.test/c.ics" });
        await data.addCalendar({ url: "https://good.test/c.ics" });
        const evs = await data.events("20261009", "20261011");
        expect(evs.map(e => e.name)).toEqual(["Company annual party"]);
    });
});

describe("recurring subscription events", () => {
    it("expands recurrence rules within query range; event id unique per occurrence", async () => {
        const ics = [
            "BEGIN:VCALENDAR",
            "BEGIN:VEVENT", "UID:r1", "DTSTART;VALUE=DATE:20261010",
            "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:Standup", "END:VEVENT",
            "END:VCALENDAR",
        ].join("\r\n");
        const { data } = makeDeps({ fetch: async () => ics });
        await data.addCalendar({ url: "https://a.test/c.ics", name: "Work", color: "#123456" });
        const evs = await data.events("20261010", "20261014");
        expect(evs.map(e => e.start.slice(0, 8))).toEqual(["20261010", "20261011", "20261012"]);
        expect(new Set(evs.map(e => e.id)).size).toBe(3);
    });
});

describe("i18n data boundary", () => {
    it("invalid/duplicate URL throws an error with code (UI localizes)", async () => {
        const { data } = makeDeps();
        await expect(data.addCalendar({ url: "ftp://x" })).rejects.toMatchObject({ code: "invalid-url" });
        await data.addCalendar({ url: "https://a.test/c.ics" });
        await expect(data.addCalendar({ url: "https://a.test/c.ics" })).rejects.toMatchObject({ code: "duplicate-url" });
    });

    it("new subscription's default name persists fallbackName once; existing names don't change with locale", async () => {
        const { data } = makeDeps();
        await data.addCalendar({ url: "https://[", fallbackName: "Calendar subscription" });
        await data.addCalendar({ url: "https://b.test/c.ics", name: "Work calendar" });
        const names = (await data.calendars()).map(s => s.name);
        expect(names).toEqual(["Calendar subscription", "Work calendar"]);
    });

    it("ICS missing SUMMARY returns empty name (display layer localizes placeholder, doesn't persist)", async () => {
        const ics = [
            "BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:no-title", "DTSTART;VALUE=DATE:20261010", "END:VEVENT", "END:VCALENDAR",
        ].join("\r\n");
        const { data } = makeDeps({ fetch: async () => ics });
        await data.addCalendar({ url: "https://a.test/c.ics" });
        const evs = await data.events("20261010", "20261011");
        expect(evs).toHaveLength(1);
        expect(evs[0].name).toBe("");
    });
});
