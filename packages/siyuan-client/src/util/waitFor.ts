/**
 * Bounded polling: **wait until a write is actually visible** before continuing.
 *
 * Why it is needed: after SiYuan's `setBlockAttrs` returns code=0, querying via SQL
 * **still cannot see the new value** — measured on a real device: reads None at 0s, sees it
 * at 1s. The view's "reload right after writing" then reads stale values, looking like it
 * did not take effect.
 *
 * So wait after writing. Returns whether it succeeded or timed out, **without throwing** —
 * the write itself already succeeded, and callers should not fail because "I did not wait
 * long enough".
 */

export interface WaitOptions {
    timeoutMs?: number;
    intervalMs?: number;
}

export async function waitFor<T>(
    fn: () => Promise<T>,
    ok: (value: T) => boolean,
    opts: WaitOptions = {},
): Promise<T | null> {
    const timeoutMs = opts.timeoutMs ?? 3000;
    const intervalMs = opts.intervalMs ?? 120;
    const deadline = Date.now() + timeoutMs;
    let last: T | null = null;

    for (;;) {
        try {
            const v = await fn();
            last = v;
            if (ok(v)) {
                return v;
            }
        } catch {
            // Query may fail transiently; keep retrying
        }
        if (Date.now() >= deadline) {
            return last;
        }
        await new Promise(r => setTimeout(r, intervalMs));
    }
}
