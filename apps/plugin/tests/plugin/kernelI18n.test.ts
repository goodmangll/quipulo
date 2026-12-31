import { enI18n } from "@quipulo/i18n";
import { describe, expect, it } from "vitest";
import {
    createKernelLocaleState, createWebhookChannel, parseConfLang, refreshKernelLocale,
} from "../../src/plugin/kernelI18n";

const EVENT = {
    blockId: "b1", title: "Plan", remindAt: "202610100900", due: "20261010", pri: "high" as const, list: "Work",
};

describe("kernel locale state and getConf parsing", () => {
    it("only accepts data.conf.lang when code===0", () => {
        expect(parseConfLang({ code: 0, data: { conf: { lang: "en-US" } } })).toBe("en-US");
        expect(parseConfLang({ code: 0, data: { conf: { lang: "zh-CN" } } })).toBe("zh-CN");
        expect(parseConfLang({ code: -1, msg: "fail", data: { conf: { lang: "en-US" } } })).toBeNull();
        expect(parseConfLang({ code: 0, data: {} })).toBeNull();
        expect(parseConfLang(null)).toBeNull();
    });

    it("initial zh_CN; switches after successful refresh; failure/non-0 keeps last known value", async () => {
        const state = createKernelLocaleState();
        expect(state.locale()).toBe("zh_CN");
        expect(state.current().t("view.today")).toBe("今天");

        await refreshKernelLocale(state, async () => ({ code: 0, data: { conf: { lang: "en-US" } } }));
        expect(state.locale()).toBe("en_US");
        expect(state.current().t("view.today")).toBe("Today");

        await refreshKernelLocale(state, async () => ({ code: -1, data: { conf: { lang: "zh-CN" } } }));
        expect(state.locale()).toBe("en_US");
        await refreshKernelLocale(state, async () => { throw new Error("network"); });
        expect(state.locale()).toBe("en_US");

        await refreshKernelLocale(state, async () => ({ code: 0, data: { conf: { lang: "zh-CN" } } }));
        expect(state.locale()).toBe("zh_CN");
    });
});

describe("webhook channel generates payload.text in the current locale", () => {
    it("English text and structured fields; missing URL sends no request", async () => {
        const state = createKernelLocaleState("en_US");
        const sent: { url: string; payload: string; timeoutMs: number }[] = [];
        const channel = createWebhookChannel(() => state.current(), async (input) => {
            sent.push(input);
            return { ok: true };
        });
        expect(channel.id).toBe("webhook");
        expect(await channel.send(EVENT, { webhook: "" })).toMatchObject({ ok: false });
        expect(sent).toHaveLength(0);

        const result = await channel.send(EVENT, { webhook: "https://hook.test/notify" });
        expect(result).toEqual({ ok: true });
        expect(sent).toHaveLength(1);
        const body = JSON.parse(sent[0].payload) as Record<string, unknown>;
        expect(body).toMatchObject({ blockId: "b1", title: "Plan", priority: "high", due: "20261010" });
        expect(String(body.text)).toContain("Priority: High");
        expect(String(body.text)).toContain("Plan");
        expect(String(body.text)).not.toMatch(/[\u3400-\u9FFF]/);

        // After switching locale, the same channel immediately uses the new language
        state.update("zh-CN");
        await channel.send(EVENT, { webhook: "https://hook.test/notify" });
        expect(String((JSON.parse(sent[1].payload) as { text?: unknown }).text)).toContain("优先级 高");
    });

    it("kernel locale object and webhook payload work without Intl", async () => {
        const original = globalThis.Intl;
        try {
            // @ts-expect-error emulate goja: no Intl
            globalThis.Intl = undefined;
            const state = createKernelLocaleState("en_US");
            const sent: string[] = [];
            const channel = createWebhookChannel(() => state.current(), async (input) => {
                sent.push(input.payload);
                return { ok: true };
            });
            expect(await channel.send(EVENT, { webhook: "https://hook.test" })).toEqual({ ok: true });
            expect(String((JSON.parse(sent[0]) as { text?: unknown }).text)).toContain("Priority: High");
            expect(enI18n.t("view.today")).toBe("Today");
        } finally {
            globalThis.Intl = original;
        }
    });

    it("proxy exception becomes a failure result, doesn't throw", async () => {
        const state = createKernelLocaleState("en_US");
        const channel = createWebhookChannel(() => state.current(), async () => { throw new Error("proxy down"); });
        expect(await channel.send(EVENT, { webhook: "https://hook.test" })).toEqual({ ok: false, detail: "proxy down" });
    });
});
