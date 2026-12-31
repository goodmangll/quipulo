/**
 * Reminder abstraction layer types.
 *
 * **This layer only defines shapes; it contains no channel implementations.**
 * Adding a concrete channel (WeCom bot / Bark / ServerChan / Telegram / DingTalk…)
 * = implement `NotifyChannel` below, then give it a config entry.
 */

import type { Priority } from "../model/priority";

/** One "what to push when" item */
export interface RemindEvent {
    /** Task block id */
    blockId: string;
    title: string;
    /** Reminder time, `yyyyMMddHHmm` (absolute time; see the design notes in model/remind) */
    remindAt: string;
    /** Due time, `yyyyMMdd` or `yyyyMMddHHmm` */
    due?: string;
    /** Priority level */
    pri?: Priority;
    /** Lightweight list name */
    list?: string;
}

/** One task record (from a SQL query; field names match the database) */
export interface TaskRow {
    id: string;
    title: string;
    /** Space-separated list of absolute times */
    remind?: string;
    due?: string;
    /** Raw priority attribute value 1/2/3 */
    pri?: string;
    list?: string;
}

export interface NotifyResult { ok: boolean; detail?: string }

/** One push destination */
export interface NotifyChannel {
    /** Stable identifier used as the config key */
    readonly id: string;
    /** Name shown in the panel */
    readonly label: string;
    /** Which config keys are required (the panel renders inputs from this) */
    configKeys: () => string[];
    send: (event: RemindEvent, config: Record<string, string>) => Promise<NotifyResult>;
}

/** One config per channel: `{ [channelId]: { ...configKeys } }` */
export type ChannelConfig = Record<string, Record<string, string> | undefined>;

export interface DispatchResult {
    channelId: string;
    ok: boolean;
    detail?: string;
}
