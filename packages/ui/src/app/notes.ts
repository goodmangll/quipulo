/**
 * Body/notes: "show locally first, kernel catches up later" — **fixes "added but empty"**.
 *
 * ## Why this exists (root cause, verified)
 *
 * SiYuan's SQL index has a **2.5–4 second** visibility delay: `appendBlock` returns `code=0` immediately,
 * but an immediate SQL query **doesn't see** the block (reproduced on an isolated kernel: it appeared 4s later).
 * The App's notes only **re-read once** after submit → so the user sees "added, still empty".
 * This is not "notes are useless", it's **putting the kernel's index delay in the UI path**.
 *
 * ## This version does only two things (deliberately restrained)
 *
 * 1. **Optimistic display**: after submit, attach the block to the local list immediately (temporary id with `pending-` prefix);
 * 2. **Bounded read-back convergence**: poll within a timeout until the remote actually has it, then swap in the remote item (temporary item disappears).
 *
 * **Not included** (left for later): offline write queue, retry backoff, tombstones, conflict markers.
 * So this file has no "write again automatically after failure" logic — write failures are reported **honestly to the user** by the caller,
 * never swallowed silently (`toast` on the app side), consistent with the repo's "no silent degradation" rule.
 */

/** One paragraph in the body (matches `siyuan-client`'s `BodyBlock` shape, only fields we use) */
export interface NoteBlock {
    id: string;
    text: string;
}

/** Prefix for optimistic item ids — lets read-back convergence recognize which items were added locally */
export const PENDING_PREFIX = "pending-";

/**
 * Optimistic append: immediately add an item at the end of the local list.
 *
 * Pure function (does not mutate input) — so tests can verify it directly without rendering components.
 */
export function optimisticAppend(body: NoteBlock[], text: string, pendingId: string): NoteBlock[] {
    const t = (text ?? "").trim();
    if (!t) {
        return body;
    }
    return [...body, { id: pendingId, text: t }];
}

/** Whether this text appeared remotely (uses "contains" rather than equality: the kernel round-trips markdown and may add trailing whitespace) */
export function hasText(body: NoteBlock[], text: string): boolean {
    const t = (text ?? "").trim();
    return t !== "" && body.some(b => b.text.trim().includes(t));
}

export interface ReadBackResult<T> {
    value: T | null;
    /** Whether the condition was met before the timeout */
    ok: boolean;
    attempts: number;
}

/**
 * Bounded read-back: call `read()` repeatedly until `done()` is true or timeout.
 *
 * - **Read failure is not failure**: the kernel may be restarting or the network flaky, so keep trying (last error is swallowed;
 *   the caller decides how to inform the user based on `ok=false`).
 * - **Timeout is not an exception**: return `ok=false` + the last value read; the caller just keeps the optimistic item.
 */
export async function readBackUntil<T>(
    read: () => Promise<T>,
    done: (value: T) => boolean,
    opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<ReadBackResult<T>> {
    const timeoutMs = opts.timeoutMs ?? 8000;
    const intervalMs = opts.intervalMs ?? 800;
    const sleep = async (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
    const deadline = Date.now() + timeoutMs;
    let value: T | null = null;
    let attempts = 0;

    for (;;) {
        attempts++;
        try {
            value = await read();
            if (done(value)) {
                return { value, ok: true, attempts };
            }
        } catch {
            // Read failed: leave it for the next poll (kernel may have just restarted)
        }
        if (Date.now() + intervalMs > deadline) {
            return { value, ok: false, attempts };
        }
        await sleep(intervalMs);
    }
}
