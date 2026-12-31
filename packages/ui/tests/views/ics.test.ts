import { toDateTimeStr } from "@quipulo/core/model/date";
import { describe, expect, it } from "vitest";
import { expandIcsEvents, parseIcs } from "../../src/views/ics";

const wrap = (body: string): string =>
    `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//CN\r\n${body}\r\nEND:VCALENDAR\r\n`;

describe("basic VEVENT", () => {
    it("all-day event: VALUE=DATE", () => {
        const ev = parseIcs(wrap([
            "BEGIN:VEVENT",
            "UID:a@test",
            "DTSTART;VALUE=DATE:20261010",
            "DTEND;VALUE=DATE:20261011",
            "SUMMARY:Company annual party",
            "END:VEVENT",
        ].join("\r\n")));
        expect(ev).toHaveLength(1);
        expect(ev[0]).toMatchObject({ uid: "a@test", summary: "Company annual party", start: "20261010", end: "20261011", allDay: true });
    });

    it("timed event: with TZID", () => {
        const ev = parseIcs(wrap([
            "BEGIN:VEVENT",
            "UID:b@test",
            "DTSTART;TZID=Asia/Shanghai:20261010T140000",
            "DTEND;TZID=Asia/Shanghai:20261010T153000",
            "SUMMARY:Review meeting",
            "END:VEVENT",
        ].join("\r\n")));
        expect(ev[0]).toMatchObject({ start: "202610101400", end: "202610101530", allDay: false });
    });

    it("UTC events converted to local time zone", () => {
        const expected = toDateTimeStr(new Date(Date.UTC(2026, 9, 10, 6, 0, 0)));
        const ev = parseIcs(wrap([
            "BEGIN:VEVENT",
            "UID:c@test",
            "DTSTART:20261010T060000Z",
            "SUMMARY:UTC event",
            "END:VEVENT",
        ].join("\r\n")));
        expect(ev[0].start).toBe(expected);
    });

    it("no DTEND → end equals start", () => {
        const ev = parseIcs(wrap([
            "BEGIN:VEVENT",
            "UID:d@test",
            "DTSTART;VALUE=DATE:20261012",
            "SUMMARY:Single day",
            "END:VEVENT",
        ].join("\r\n")));
        expect(ev[0].end).toBe("20261012");
    });
});

describe("line folding and escaping", () => {
    it("folded long lines (CRLF + space) rejoin", () => {
        const ev = parseIcs(wrap([
            "BEGIN:VEVENT",
            "UID:e@test",
            "DTSTART;VALUE=DATE:20261013",
            "SUMMARY:This is a very long title\r\n second half",
            "END:VEVENT",
        ].join("\r\n")));
        expect(ev[0].summary).toBe("This is a very long titlesecond half");
    });
    it("escaped characters restored", () => {
        const ev = parseIcs(wrap([
            "BEGIN:VEVENT",
            "UID:f@test",
            "DTSTART;VALUE=DATE:20261014",
            "SUMMARY:A\\, B\\; C\\nD\\\\E",
            "END:VEVENT",
        ].join("\r\n")));
        expect(ev[0].summary).toBe("A, B; C\nD\\E");
    });
});

describe("multiple events and noise", () => {
    it("multiple VEVENTs all parsed, VTIMEZONE ignored", () => {
        const text = wrap([
            "BEGIN:VTIMEZONE",
            "TZID:Asia/Shanghai",
            "END:VTIMEZONE",
            "BEGIN:VEVENT", "UID:x1", "DTSTART;VALUE=DATE:20261010", "SUMMARY:One", "END:VEVENT",
            "BEGIN:VEVENT", "UID:x2", "DTSTART;VALUE=DATE:20261011", "SUMMARY:Two", "END:VEVENT",
        ].join("\r\n"));
        expect(parseIcs(text).map(e => e.summary)).toEqual(["One", "Two"]);
    });
    it("events without DTSTART dropped", () => {
        const ev = parseIcs(wrap([
            "BEGIN:VEVENT", "UID:y", "SUMMARY:No date", "END:VEVENT",
        ].join("\r\n")));
        expect(ev).toEqual([]);
    });
    it("empty input returns empty array, no throw", () => {
        expect(parseIcs("")).toEqual([]);
    });
});

describe("recurring event expansion", () => {
    const ev = (lines: string[]): string => wrap(lines.join("\r\n"));

    it("DAILY + COUNT + EXDATE: excluded dates absent, COUNT still consumes occurrences", () => {
        const events = parseIcs(ev([
            "BEGIN:VEVENT",
            "UID:daily",
            "DTSTART;VALUE=DATE:20261010",
            "RRULE:FREQ=DAILY;COUNT=5",
            "EXDATE;VALUE=DATE:20261012",
            "SUMMARY:Standup",
            "END:VEVENT",
        ]));
        const out = expandIcsEvents(events, "20261010", "20261020");
        expect(out.map(e => e.start)).toEqual(["20261010", "20261011", "20261013", "20261014"]);
        expect(out.map(e => e.end)).toEqual(["20261011", "20261012", "20261014", "20261015"]);
        expect(new Set(out.map(e => e.uid)).size).toBe(4);
    });

    it("UNTIL end date includes that day", () => {
        const events = parseIcs(ev([
            "BEGIN:VEVENT", "UID:until", "DTSTART;VALUE=DATE:20261010",
            "RRULE:FREQ=DAILY;UNTIL=20261012", "SUMMARY:Deadline", "END:VEVENT",
        ]));
        const out = expandIcsEvents(events, "20261001", "20261101");
        expect(out.map(e => e.start)).toEqual(["20261010", "20261011", "20261012"]);
    });

    it("WEEKLY + BYDAY expands multiple weekdays in a week", () => {
        const events = parseIcs(ev([
            "BEGIN:VEVENT", "UID:weekly", "DTSTART:20261009T090000",
            "DTEND:20261009T100000", "RRULE:FREQ=WEEKLY;BYDAY=MO,FR", "SUMMARY:Weekly sync", "END:VEVENT",
        ]));
        const out = expandIcsEvents(events, "20261009", "20261020");
        expect(out.map(e => e.start)).toEqual([
            "202610090900", "202610120900", "202610160900", "202610190900",
        ]);
        expect(out[0].end).toBe("202610091000");
    });

    it("MONTHLY BYMONTHDAY=-1 lands on last day of month", () => {
        const events = parseIcs(ev([
            "BEGIN:VEVENT", "UID:monthly", "DTSTART;VALUE=DATE:20260131",
            "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1", "SUMMARY:Month end", "END:VEVENT",
        ]));
        const out = expandIcsEvents(events, "20260101", "20260501");
        expect(out.map(e => e.start)).toEqual(["20260131", "20260228", "20260331", "20260430"]);
    });

    it("YEARLY leap day Feb 29 skipped in non-leap years", () => {
        const events = parseIcs(ev([
            "BEGIN:VEVENT", "UID:yearly", "DTSTART;VALUE=DATE:20240229",
            "RRULE:FREQ=YEARLY", "SUMMARY:Leap day", "END:VEVENT",
        ]));
        const out = expandIcsEvents(events, "20240101", "20300101");
        expect(out.map(e => e.start)).toEqual(["20240229", "20280229"]);
    });

    it("single-day event without DTEND still found in that day's range", () => {
        const events = parseIcs(ev([
            "BEGIN:VEVENT", "UID:single", "DTSTART;VALUE=DATE:20261010", "SUMMARY:Single day", "END:VEVENT",
        ]));
        const out = expandIcsEvents(events, "20261010", "20261011");
        expect(out).toHaveLength(1);
        expect(expandIcsEvents(events, "20261011", "20261012")).toEqual([]);
    });

    it("all-day multi-day event DTEND exclusive; any overlapping day shows it", () => {
        const events = parseIcs(ev([
            "BEGIN:VEVENT", "UID:multi", "DTSTART;VALUE=DATE:20261010",
            "DTEND;VALUE=DATE:20261012", "SUMMARY:Business trip", "END:VEVENT",
        ]));
        expect(expandIcsEvents(events, "20261011", "20261012")).toHaveLength(1);
        expect(expandIcsEvents(events, "20261012", "20261013")).toEqual([]);
    });
});
