import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatRemindMessage, remindPayload } from "@quipulo/core/notify/format";
import { describe, expect, it } from "vitest";
import {
    CATALOG_MARK, createCoreI18n, createI18n, formatDayHeading, formatMonthDay, formatMonthDayYear,
    formatMonthYear, formatWeekdayShort, formatWeekRange, isCatalog, normalizeLocale,
    weekdayHeadersByLocale,
} from "../src";
import enUS from "../src/locales/en_US.json";
import zhCN from "../src/locales/zh_CN.json";

const placeholder = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

describe("i18n catalog integrity", () => {
    it("Chinese and English key sets match, no empty values, placeholders match", () => {
        const zk = Object.keys(zhCN).filter(k => !k.startsWith("__")).sort();
        const ek = Object.keys(enUS).filter(k => !k.startsWith("__")).sort();
        expect(ek).toEqual(zk);
        for (const k of zk) {
            const z = (zhCN as Record<string, string>)[k];
            const e = (enUS as Record<string, string>)[k];
            expect(z.trim().length, `zh ${k}`).toBeGreaterThan(0);
            expect(e.trim().length, `en ${k}`).toBeGreaterThan(0);
            expect(placeholder(e), `placeholders ${k}`).toEqual(placeholder(z));
            expect(e, `english value has CJK: ${k}`).not.toMatch(/[\u3400-\u9FFF]/);
        }
        expect((zhCN as Record<string, string>).__catalog).toBe(CATALOG_MARK);
        expect((enUS as Record<string, string>).__catalog).toBe(CATALOG_MARK);
    });

    it("apps/plugin/i18n is in sync with the single source", () => {
        for (const name of ["zh_CN", "en_US"]) {
            const src = readFileSync(resolve(process.cwd(), `packages/i18n/src/locales/${name}.json`), "utf8");
            const plugin = readFileSync(resolve(process.cwd(), `apps/plugin/i18n/${name}.json`), "utf8");
            expect(plugin).toBe(src);
        }
    });
});

describe("locale normalization and translator", () => {
    it("Simplified Chinese maps to zh_CN; others/missing fall back to en_US", () => {
        expect(normalizeLocale("zh-CN")).toBe("zh_CN");
        expect(normalizeLocale("zh_CN")).toBe("zh_CN");
        expect(normalizeLocale("zh-Hans")).toBe("zh_CN");
        expect(normalizeLocale("zh")).toBe("zh_CN");
        expect(normalizeLocale("zh-TW")).toBe("en_US");
        expect(normalizeLocale("ja")).toBe("en_US");
        expect(normalizeLocale("")).toBe("en_US");
        expect(normalizeLocale(undefined)).toBe("en_US");
    });

    it("host catalog is adopted only with matching marker and locale", () => {
        const custom = { "__catalog": CATALOG_MARK, "__locale": "en_US", "view.today": "Custom Today" };
        expect(isCatalog(custom)).toBe(true);
        expect(isCatalog({ "view.today": "x" })).toBe(false);
        const i18n = createI18n("en_US", { messages: custom });
        expect(i18n.t("view.today")).toBe("Custom Today");
        expect(i18n.t("view.board")).toBe("Board"); // remaining keys are filled from the English catalog
    });

    it("missing keys fall back to the other locale, then the key; interpolation works", () => {
        const i18n = createI18n("zh_CN");
        expect(i18n.t("items.one", { count: 1 })).toBe("1 项");
        expect(i18n.t("missing.key" as never)).toBe("missing.key");
        const partial = { "__catalog": CATALOG_MARK, "__locale": "zh_CN", "view.board": "自定义看板" };
        const zh = createI18n("zh_CN", { messages: partial });
        expect(zh.t("view.board")).toBe("自定义看板");
        expect(zh.t("view.today")).toBe("今天"); // host catalog missing a key → filled from same-locale builtin
    });

    it("plurals: English one/other, same copy in Chinese", () => {
        const en = createI18n("en_US");
        expect(en.tp("items", 1, { count: 1 })).toBe("1 item");
        expect(en.tp("items", 2, { count: 2 })).toBe("2 items");
        const zh = createI18n("zh_CN");
        expect(zh.tp("items", 1, { count: 1 })).toBe("1 项");
        expect(zh.tp("items", 2, { count: 2 })).toBe("2 项");
    });
});

describe("date formatting (deterministic, independent of host ICU output)", () => {
    it("Chinese keeps existing format", () => {
        expect(formatMonthDay("20261010", "zh_CN")).toBe("10月10日");
        expect(formatMonthDayYear("20270105", "zh_CN")).toBe("2027年1月5日");
        expect(formatMonthYear("20261001", "zh_CN")).toBe("2026 年 10 月");
        expect(formatWeekdayShort("20261010", "zh_CN")).toBe("周六");
        expect(formatDayHeading("20261010", "zh_CN")).toBe("2026 年 10 月 10 日 · 周六");
        expect(weekdayHeadersByLocale(1, "zh_CN")).toEqual(["一", "二", "三", "四", "五", "六", "日"]);
        expect(formatWeekRange(["20261005", "20261011"], "zh_CN")).toBe("2026 年 10 月 5 – 11 日");
    });

    it("English uses fixed month/weekday names", () => {
        expect(formatMonthDay("20261010", "en_US")).toBe("Oct 10");
        expect(formatMonthDayYear("20270105", "en_US")).toBe("Jan 5, 2027");
        expect(formatMonthYear("20261001", "en_US")).toBe("October 2026");
        expect(formatWeekdayShort("20261010", "en_US")).toBe("Sat");
        expect(formatDayHeading("20261010", "en_US")).toBe("Saturday, October 10, 2026");
        expect(weekdayHeadersByLocale(1, "en_US")[0]).toBe("Mon");
        expect(formatWeekRange(["20261005", "20261011"], "en_US")).toBe("Oct 5 – 11, 2026");
        expect(formatWeekRange(["20261026", "20261101"], "en_US")).toBe("Oct 26 – Nov 1, 2026");
        expect(formatWeekRange(["20261228", "20270103"], "en_US")).toBe("Dec 28, 2026 – Jan 3, 2027");
    });
});

describe("reminder kernel entry has no Intl dependency", () => {
    it("reminder text from the core entry still renders when Intl is unavailable", () => {
        const original = globalThis.Intl;
        try {
            // @ts-expect-error simulate goja: no Intl
            globalThis.Intl = undefined;
            const en = createCoreI18n("en_US");
            const msg = formatRemindMessage({
                blockId: "b1", title: "Plan", remindAt: "202610100900", pri: "high", list: "Work",
            }, en);
            expect(msg).toContain("Priority: High");
            expect(msg).toContain("Plan");
            expect(remindPayload({
                blockId: "b1", title: "Plan", remindAt: "202610100900",
            }, en).text).toContain("Plan");
        } finally {
            globalThis.Intl = original;
        }
    });
});
