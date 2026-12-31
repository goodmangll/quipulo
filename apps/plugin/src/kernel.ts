/**
 * Kernel plugin: reminder daemon + Agent capabilities.
 *
 *   reminders: scan DB → compute due events → dispatch via CHANNELS → log → advance cursor
 *   Agent: register read capability always; register write capability only while enabled in settings
 *
 * **Channel split**: the kernel handles **webhook** (works while the UI is closed);
 * in-SiYuan toasts and desktop notifications run in the front end (goja has no DOM, can't show notifications).
 * The front end writes config into the same settings file, which the kernel reads.
 *
 * Runs in the goja runtime inside SiYuan's kernel process: `setInterval` works,
 * `require` only has url/util, file I/O must go through `siyuan.storage`.
 */

import type { ChannelConfig, NotifyChannel, NotifyResult } from "@quipulo/core/notify/dispatch";
import type { TaskRow } from "@quipulo/core/notify/scan";
import type { AgentRuntime } from "./agent/runtime";
import type { AgentCapabilityRegistry } from "./agent/types";
import type { ForwardProxyInput } from "./plugin/kernelI18n";
import type { QuipuloSettings } from "./settings";
import { ATTR } from "@quipulo/core/model/attrs";
import { dispatch } from "@quipulo/core/notify/dispatch";
import { formatRemindMessage, remindPayload } from "@quipulo/core/notify/format";
import { advanceCursor, dueEvents, isStaleCursor } from "@quipulo/core/notify/scan";
import { createAgentRuntime } from "./agent/runtime";
import { installKernelTransport } from "./agent/transport";
import { createKernelLocaleState, createWebhookChannel, refreshKernelLocale } from "./plugin/kernelI18n";
import { parseSettings } from "./settings";

// Global object in goja has no type definitions; declare the minimal surface here
declare const siyuan: {
    plugin: {
        name: string;
        platform: string;
        lifecycle: {
            onload?: () => void | Promise<void>;
            onrunning?: () => void | Promise<void>;
            onunload?: () => void | Promise<void>;
        };
    };
    logger: {
        info: (...args: unknown[]) => Promise<void>;
        warn: (...args: unknown[]) => Promise<void>;
        error: (...args: unknown[]) => Promise<void>;
    };
    storage: {
        get: (path: string) => Promise<{ text: () => Promise<string> }>;
        put: (path: string, content: string) => Promise<void>;
        watcher?: {
            add: (path: string) => Promise<void>;
            remove: (path: string) => Promise<void>;
        };
    };
    client: {
        /** ⚠️ Can only call **SiYuan's own** APIs: path must start with `/` */
        fetch: (path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
    };
    agent?: AgentCapabilityRegistry;
    event?: {
        handler: ((event: { type?: string; detail?: { path?: string } }) => void | Promise<void>) | null;
    };
};

const TICK_MS = 60_000;
const STATE_PATH = "remind-state.json";

/**
 * Registered push channels.
 *
 * **Currently empty** — the abstraction is ready; adding a channel (WeCom bot / Bark / ServerChan / Telegram…)
 * means adding a `NotifyChannel` implementation to this array and giving it a config entry.
 * With an empty array this daemon **only logs and has no side effects**, so it's safe to run.
 */
export const SETTINGS_PATH = "settings.json";

/** Read shared settings; missing/broken falls back to defaults, never throws. */
export async function loadKernelSettings(): Promise<QuipuloSettings> {
    try {
        const obj = await siyuan.storage.get(SETTINGS_PATH);
        return parseSettings(await obj.text());
    } catch {
        return parseSettings(null);
    }
}

/** Persist shared settings (same file the front-end settings dialog writes). */
async function saveKernelSettings(settings: QuipuloSettings): Promise<void> {
    await siyuan.storage.put(SETTINGS_PATH, JSON.stringify(settings, null, 2));
}

const localeState = createKernelLocaleState("zh_CN");

/** POST via SiYuan forward proxy; result goes to the webhook channel */
async function forwardProxy(input: ForwardProxyInput): Promise<NotifyResult> {
    const res = await siyuan.client.fetch("/api/network/forwardProxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            url: input.url,
            method: "POST",
            contentType: "application/json",
            payload: input.payload,
            headers: [],
            timeout: input.timeoutMs,
        }),
    });
    const body = await res.json() as { code?: number; msg?: string; data?: { status?: number } };
    if (body?.code !== 0) {
        return { ok: false, detail: body?.msg ?? `forwardProxy code=${body?.code}` };
    }
    const status = body?.data?.status ?? 0;
    return { ok: status >= 200 && status < 300, detail: `HTTP ${status}` };
}

export const webhookChannel: NotifyChannel = createWebhookChannel(() => localeState.current(), forwardProxy);
export const CHANNELS: NotifyChannel[] = [webhookChannel];

/** Read SiYuan's current UI language (envelope for /api/system/getConf: { code, data: { conf: { lang } } }) */
async function fetchConf(): Promise<unknown> {
    const res = await siyuan.client.fetch("/api/system/getConf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
    });
    return res.json();
}

interface KernelState {
    /** Up to which moment events were pushed (`yyyyMMddHHmm`) */
    cursor: string;
    /** Cumulative count of events that should have fired, for observing liveness */
    seen: number;
}

let state: KernelState = { cursor: "", seen: 0 };
let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

const pad = (n: number): string => String(n).padStart(2, "0");

/** Local-timezone `yyyyMMddHHmm` (matches model/date convention) */
export function nowStr(d: Date = new Date()): string {
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;
}

async function loadState(): Promise<{ loaded: boolean }> {
    try {
        const obj = await siyuan.storage.get(STATE_PATH);
        const parsed = JSON.parse(await obj.text()) as Partial<KernelState>;
        state = { cursor: String(parsed.cursor ?? ""), seen: Number(parsed.seen ?? 0) };
        return { loaded: true };
    } catch {
        return { loaded: false };
    }
}

async function saveState(): Promise<void> {
    try {
        await siyuan.storage.put(STATE_PATH, JSON.stringify(state));
    } catch (e) {
        await siyuan.logger.warn("[Quipulo] failed to save reminder cursor", String(e));
    }
}

/** Query tasks that have a reminder and aren't done */
async function queryTasks(): Promise<TaskRow[] | null> {
    const stmt = `
select b.id, b.content as title,
       (select value from attributes where block_id=b.id and name='${ATTR.remind}') as remind,
       (select value from attributes where block_id=b.id and name='${ATTR.due}') as due,
       (select value from attributes where block_id=b.id and name='${ATTR.pri}') as pri,
       (select value from attributes where block_id=b.id and name='${ATTR.list}') as list
from blocks b
where b.type='d'
  and exists (select 1 from attributes a where a.block_id=b.id and a.name='${ATTR.task}' and a.value='1')
  and (select value from attributes where block_id=b.id and name='${ATTR.done}') is null
  and (select value from attributes where block_id=b.id and name='${ATTR.remind}') is not null
  and (select value from attributes where block_id=b.id and name='${ATTR.abandoned}') is null
order by b.updated desc
limit 200`.trim();

    const res = await siyuan.client.fetch("/api/query/sql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stmt }),
    });
    if (!res.ok) {
        await siyuan.logger.warn("[Quipulo] SQL query failed", String(res.status));
        return null;
    }
    const body = await res.json() as { code?: number; data?: TaskRow[] };
    return body?.code === 0 ? (body.data ?? []) : null;
}

/**
 * One heartbeat.
 *
 * On first run initialize the cursor to **now** (not an empty string) —
 * otherwise every stale reminder in history would fire at once when the plugin is enabled.
 */
export async function tick(): Promise<void> {
    const now = nowStr();
    if (isStaleCursor(state.cursor, now)) {
        await siyuan.logger.info(`[Quipulo] reminder backlog skipped on tick: cursor=${state.cursor} -> ${now}`);
        state.cursor = now;
        await saveState();
        return;
    }
    const rows = await queryTasks();
    if (rows === null) {
        return;
    }
    const events = dueEvents(rows, now, state.cursor);

    if (events.length === 0) {
        // Keep the cursor at the last successful scan so a future shutdown only replays recent gaps.
        if (now > state.cursor) {
            state.cursor = now;
            await saveState();
        }
        return;
    }
    state.seen += events.length;

    // Refresh locale each round (when there are reminders): language switch needs no kernel restart
    await refreshKernelLocale(localeState, fetchConf);
    const i18n = localeState.current();

    // Read config every round — changing settings needs no kernel restart
    const settings = await loadKernelSettings();
    // ChannelConfig is two levels: "channel id → that channel's config key/values"
    const config: ChannelConfig = { webhook: { webhook: settings.webhook ?? "" } };

    for (const ev of events) {
        await siyuan.logger.info(
            `[Quipulo] reminder due ${formatRemindMessage(ev, i18n)} payload=${JSON.stringify(remindPayload(ev, i18n))}`,
        );
        const results = await dispatch(CHANNELS, config, ev);
        for (const r of results) {
            // A channel failure **does not affect** other events or cursor advance (next one still fires)
            await siyuan.logger.info(`[Quipulo] channel ${r.channelId} ok=${r.ok} ${r.detail ?? ""}`);
        }
    }

    const nextCursor = advanceCursor(state.cursor, events);
    state.cursor = now > nextCursor ? now : nextCursor;
    await saveState();
}

export async function start(): Promise<void> {
    const { loaded } = await loadState();
    const now = nowStr();
    const validCursor = /^\d{12}$/.test(state.cursor);
    if (!loaded) {
        state.cursor = now;
        await saveState();
        await siyuan.logger.info(`[Quipulo] first run: cursor initialized to ${state.cursor} (historical reminders are not replayed)`);
    } else if (!validCursor || isStaleCursor(state.cursor, now)) {
        await siyuan.logger.info(`[Quipulo] reminder backlog skipped: cursor=${validCursor ? state.cursor : "(invalid)"} -> ${now}`);
        state.cursor = now;
        await saveState();
    }
    await siyuan.logger.info(`[Quipulo] reminder daemon started cursor=${state.cursor} channels=${CHANNELS.length}`);

    if (typeof setInterval !== "function") {
        await siyuan.logger.warn("[Quipulo] setInterval is unavailable in this runtime; heartbeat not started");
        return;
    }
    timer = setInterval(() => {
        // Never allow overlapping ticks: a webhook timeout can exceed the 60s interval.
        if (ticking) {
            return;
        }
        ticking = true;
        void (async () => {
            try {
                await tick();
            } catch (e) {
                await siyuan.logger.error("[Quipulo] tick failed", String(e));
            } finally {
                ticking = false;
            }
        })();
    }, TICK_MS);
}

export function stop(): void {
    if (timer !== null) {
        clearInterval(timer);
        timer = null;
    }
}

let agentRuntime: AgentRuntime | null = null;

async function subscribeSettings(onChange: () => Promise<void> | void): Promise<() => Promise<void> | void> {
    const watcher = siyuan.storage.watcher;
    const event = siyuan.event;
    if (!watcher || !event) {
        return () => {};
    }
    await watcher.add("./");
    event.handler = async (ev) => {
        if (ev?.type !== "fs-notify") {
            return;
        }
        const path = String(ev.detail?.path ?? "");
        if (path === "" || path.endsWith("settings.json")) {
            await onChange();
        }
    };
    return async () => {
        if (event.handler) {
            event.handler = null;
        }
        await watcher.remove("./");
    };
}

siyuan.plugin.lifecycle.onload = async () => {
    installKernelTransport(siyuan.client);
    await start();
    agentRuntime = createAgentRuntime({
        agent: siyuan.agent,
        logger: siyuan.logger,
        loadSettings: loadKernelSettings,
        saveSettings: saveKernelSettings,
        subscribeSettings,
    });
    await agentRuntime.start();
};
/**
 * `onrunning` is a **real stage** in the kernel plugin lifecycle:
 *
 *   ready → loading → loaded → running → stopping → stopped
 *            ↓onload   ↓onloaded  ↓onrunning  ↓onunload
 *
 * The official reference implementation (siyuan-note/plugin-sample/src/kernel.ts) binds all three hooks.
 * Not binding it doesn't stop the plugin from working, but **the kernel logs an Error on every load**:
 * `lifecycle hook ["onrunning"] error: ... not bound to a function`
 * (17 entries accumulated in local logs; several plugins do this.)
 *
 * We have nothing to do here: the official code does an HTTP RPC loop and
 * WebSocket / SSE clients at this stage, neither of which we use — the reminder daemon only needs
 * `setInterval` plus the kernel REST API, so `onload` is enough. Binding an empty implementation
 * fulfills the contract.
 */
siyuan.plugin.lifecycle.onrunning = () => { /* Intentionally empty, see above */ };
siyuan.plugin.lifecycle.onunload = async () => {
    stop();
    if (agentRuntime) {
        await agentRuntime.stop();
        agentRuntime = null;
    }
};
