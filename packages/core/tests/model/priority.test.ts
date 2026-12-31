import { describe, expect, it } from "vitest";
import { parsePriority, priorityAttr } from "../../src/model/priority";

describe("parsing", () => {
    it("'1'/'2'/'3' -> high / medium / low", () => {
        expect(parsePriority("1")).toBe("high");
        expect(parsePriority("2")).toBe("medium");
        expect(parsePriority("3")).toBe("low");
    });
    it("empty / '0' / invalid -> none", () => {
        expect(parsePriority(undefined)).toBe("none");
        expect(parsePriority(null)).toBe("none");
        expect(parsePriority("")).toBe("none");
        expect(parsePriority("0")).toBe("none");
        expect(parsePriority("abc")).toBe("none");
        expect(parsePriority("4")).toBe("none");
    });
});

describe("serialization", () => {
    it("high/medium/low -> '1'/'2'/'3'", () => {
        expect(priorityAttr("high")).toBe("1");
        expect(priorityAttr("medium")).toBe("2");
        expect(priorityAttr("low")).toBe("3");
    });
    it("none -> null (means \"delete attribute\", not write an empty string)", () => {
        expect(priorityAttr("none")).toBeNull();
    });
});

describe("round-trip consistency", () => {
    it("every level round-trips", () => {
        for (const lv of ["high", "medium", "low"] as const) {
            expect(parsePriority(priorityAttr(lv))).toBe(lv);
        }
        expect(parsePriority(priorityAttr("none"))).toBe("none");
    });
});
