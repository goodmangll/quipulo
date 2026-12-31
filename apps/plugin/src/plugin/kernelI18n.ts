import type { NotifyChannel, NotifyResult } from "@quipulo/core/notify/types";
/**
 * i18n helpers for the kernel reminder daemon (runs in goja: only @quipulo/i18n/core, no DOM/Intl).
 */
import type { CoreI18n, Locale } from "@quipulo/i18n/core";
import { remindPayload } from "@quipulo/core/notify/format";
import { createCoreI18n, normalizeLocale } from "@quipulo/i18n/core";

export interface KernelLocaleState {
    current: () => CoreI18n;
    locale: () => Locale;
    update: (raw: string | null | undefined) => void;
}

/**
 * Use zh_CN before the first config read and keep the last successful locale on read failure;
 * once SiYuan's `data.conf.lang` is read, normalize by the normal rules.
 */
export function createKernelLocaleState(initial: Locale = "zh_CN"): KernelLocaleState {
    let locale: Locale = initial;
    let i18n = createCoreI18n(locale);
    return {
        current: () => i18n,
        locale: () => locale,
        update(raw) {
            if (!raw) {
                return;
            }
            const next = normalizeLocale(raw);
            if (next !== locale || i18n.locale !== next) {
                locale = next;
                i18n = createCoreI18n(locale);
            }
        },
    };
}

/** `/api/system/getConf` response envelope: only read data.conf.lang when code === 0 */
export function parseConfLang(body: unknown): string | null {
    if (body == null || typeof body !== "object") {
        return null;
    }
    const b = body as { code?: unknown; data?: { conf?: { lang?: unknown } } };
    if (b.code !== 0) {
        return null;
    }
    const lang = b.data?.conf?.lang;
    return typeof lang === "string" && lang.trim() ? lang : null;
}

/** Refresh locale on each heartbeat / reminder; on failure keep last known value, never throw */
export async function refreshKernelLocale(
    state: KernelLocaleState,
    fetchConf: () => Promise<unknown>,
): Promise<void> {
    try {
        const lang = parseConfLang(await fetchConf());
        if (lang) {
            state.update(lang);
        }
    } catch {
        // keep lastKnownLocale
    }
}

export interface ForwardProxyInput {
    url: string;
    payload: string;
    timeoutMs: number;
}

export type ForwardProxy = (input: ForwardProxyInput) => Promise<NotifyResult>;

function usableWebhook(url: string | undefined): string | null {
    const u = (url ?? "").trim();
    return /^https?:\/\/\S+$/i.test(u) ? u : null;
}

/**
 * Webhook channel factory: payload.text follows the current locale; a proxy failure returns a failure result instead of throwing.
 * label is the kernel-internal channel identifier (never shown in UI).
 */
export function createWebhookChannel(getI18n: () => CoreI18n, forward: ForwardProxy): NotifyChannel {
    return {
        id: "webhook",
        label: "Webhook",
        configKeys: () => ["webhook"],
        async send(event, cfg) {
            const url = usableWebhook(typeof cfg.webhook === "string" ? cfg.webhook : undefined);
            if (!url) {
                return { ok: false, detail: "webhook not configured" };
            }
            try {
                return await forward({
                    url,
                    payload: JSON.stringify(remindPayload(event, getI18n())),
                    timeoutMs: 10_000,
                });
            } catch (e) {
                return { ok: false, detail: String((e as Error)?.message ?? e) };
            }
        },
    };
}
