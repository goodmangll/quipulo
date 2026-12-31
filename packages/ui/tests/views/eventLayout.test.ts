import type { ExternalEvent } from "../../src/views/host";
import { describe, expect, it } from "vitest";
import { eventDayRange, eventDays, layoutLanes, layoutRangeBars } from "../../src/views/eventLayout";

function ev(over: Partial<ExternalEvent> = {}): ExternalEvent {
    return {
        id: "e1", calendarId: "s1", name: "Event", color: "#3f8ae0",
        start: "20261010", end: "20261011", allDay: true,
        ...over,
    };
}

describe("multi-day ranges", () => {
    it("all-day DTEND exclusive", () => {
        expect(eventDayRange(ev({ start: "20261010", end: "20261013" })))
            .toEqual({ startDay: "20261010", endDay: "20261012" });
        expect(eventDays(ev({ start: "20261010", end: "20261013" })))
            .toEqual(["20261010", "20261011", "20261012"]);
    });
    it("missing DTEND / end equals start counts as 1 day", () => {
        expect(eventDayRange(ev({ start: "20261010", end: "20261010" })))
            .toEqual({ startDay: "20261010", endDay: "20261010" });
    });
    it("timed event crosses midnight; ending exactly at next day 00:00 does not count next day", () => {
        expect(eventDayRange(ev({
            allDay: false, start: "202610102300", end: "202610110100",
        }))).toEqual({ startDay: "20261010", endDay: "20261011" });
        expect(eventDayRange(ev({
            allDay: false, start: "202610102200", end: "202610110000",
        }))).toEqual({ startDay: "20261010", endDay: "20261010" });
    });
});

describe("strip lanes (week/month)", () => {
    const days = ["20261005", "20261006", "20261007", "20261008", "20261009", "20261010", "20261011"];

    it("cross-week events clipped and marked continuesBefore/After", () => {
        const bars = layoutRangeBars(days, [
            ev({ id: "a", start: "20261003", end: "20261008" }),
            ev({ id: "b", start: "20261009", end: "20261014" }),
        ]);
        expect(bars).toHaveLength(2);
        const a = bars.find(b => b.event.id === "a")!;
        expect(a).toMatchObject({ startCol: 0, span: 3, continuesBefore: true, continuesAfter: false });
        const b = bars.find(b => b.event.id === "b")!;
        expect(b).toMatchObject({ startCol: 4, span: 3, continuesBefore: false, continuesAfter: true });
    });

    it("overlapping events in same week get different lanes; non-overlapping reuse lane", () => {
        const bars = layoutRangeBars(days, [
            ev({ id: "a", start: "20261005", end: "20261008" }),
            ev({ id: "b", start: "20261007", end: "20261010" }),
            ev({ id: "c", start: "20261010", end: "20261011" }),
        ]);
        const lane = Object.fromEntries(bars.map(b => [b.event.id, b.lane]));
        expect(lane.a).toBe(0);
        expect(lane.b).toBe(1);
        expect(lane.c).toBe(0); // follows a (a ends 10/07, c starts 10/10)
    });

    it("allDayOnly filters out timed events", () => {
        const bars = layoutRangeBars(days, [
            ev({ id: "all", start: "20261010", end: "20261011" }),
            ev({ id: "timed", allDay: false, start: "202610101400", end: "202610101500" }),
        ], { allDayOnly: true });
        expect(bars.map(b => b.event.id)).toEqual(["all"]);
    });
});

describe("timed block lanes", () => {
    it("overlapping blocks side by side, non-overlapping takes full row", () => {
        const map = layoutLanes([
            { id: "a", start: 540, end: 600 },
            { id: "b", start: 570, end: 630 },
            { id: "c", start: 720, end: 780 },
        ]);
        expect(map.get("a")).toEqual({ lane: 0, lanes: 2 });
        expect(map.get("b")).toEqual({ lane: 1, lanes: 2 });
        expect(map.get("c")).toEqual({ lane: 0, lanes: 1 });
    });

    it("adjacent but non-overlapping (end == start) can share a lane", () => {
        const map = layoutLanes([
            { id: "a", start: 540, end: 600 },
            { id: "b", start: 600, end: 660 },
        ]);
        expect(map.get("a")).toEqual({ lane: 0, lanes: 1 });
        expect(map.get("b")).toEqual({ lane: 0, lanes: 1 });
    });
});
