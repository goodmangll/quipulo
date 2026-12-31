import { CATALOG_MARK } from "@quipulo/i18n";
import { describe, expect, it } from "vitest";
import { readSiyuanLang, resolveI18n } from "../src/i18n";

describe("plugin host i18n resolution", () => {
    it("prefer SiYuan this.i18n when it carries the catalog marker (truly follows SiYuan's loaded language)", () => {
        const host = { "__catalog": CATALOG_MARK, "__locale": "en_US", "view.today": "Host Today" };
        const i18n = resolveI18n(host, "zh-CN");
        expect(i18n.locale).toBe("en_US");
        expect(i18n.t("view.today")).toBe("Host Today");
        expect(i18n.t("view.board")).toBe("Board"); // Remaining keys filled from bundled en
    });

    it("normalize config.lang without host messages; unknown/other languages fall back to English", () => {
        expect(resolveI18n(undefined, "zh-CN").t("view.today")).toBe("今天");
        expect(resolveI18n(undefined, "zh_CN").locale).toBe("zh_CN");
        expect(resolveI18n(undefined, "zh-Hans").locale).toBe("zh_CN");
        expect(resolveI18n(undefined, "en-US").t("view.today")).toBe("Today");
        expect(resolveI18n(undefined, "zh-TW").locale).toBe("en_US");
        expect(resolveI18n(undefined, "ja").locale).toBe("en_US");
        expect(resolveI18n(undefined, "").locale).toBe("en_US");
        expect(resolveI18n(undefined, undefined).locale).toBe("en_US");
    });

    it("readSiyuanLang reads window.siyuan.config.lang, tolerates missing", () => {
        const original = (globalThis as unknown as { window?: unknown }).window;
        try {
            (globalThis as unknown as { window: unknown }).window = { siyuan: { config: { lang: "en-US" } } };
            expect(readSiyuanLang()).toBe("en-US");
            (globalThis as unknown as { window: unknown }).window = {};
            expect(readSiyuanLang()).toBeUndefined();
        } finally {
            if (original === undefined) {
                delete (globalThis as unknown as { window?: unknown }).window;
            } else {
                (globalThis as unknown as { window: unknown }).window = original;
            }
        }
    });
});
