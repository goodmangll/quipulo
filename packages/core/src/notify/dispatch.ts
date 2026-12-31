/** Dispatch one event to all configured channels. **A failure in one channel must not affect others. */

import type { ChannelConfig, DispatchResult, NotifyChannel, RemindEvent } from "./types";

export type { ChannelConfig, DispatchResult, NotifyChannel, NotifyResult, RemindEvent } from "./types";

export async function dispatch(
    channels: NotifyChannel[],
    config: ChannelConfig,
    event: RemindEvent,
): Promise<DispatchResult[]> {
    const results: DispatchResult[] = [];
    for (const ch of channels ?? []) {
        const cfg = config?.[ch.id];
        if (!cfg) {
            // Skip unconfigured channels — users only fill in the channels they actually want
            continue;
        }
        try {
            const r = await ch.send(event, cfg);
            results.push({ channelId: ch.id, ok: Boolean(r?.ok), detail: r?.detail });
        } catch (e) {
            results.push({ channelId: ch.id, ok: false, detail: (e as Error)?.message ?? String(e) });
        }
    }
    return results;
}
