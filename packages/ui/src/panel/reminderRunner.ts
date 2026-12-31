/**
 * Frontend reminder runner: **shows toasts in SiYuan + desktop notifications**.
 *
 * Why the frontend also scans: **the kernel cannot show notifications** (goja has no DOM).
 * So each side handles its part — the kernel sends webhooks (works even when the UI is closed), the frontend shows notifications (when the UI is open).
 *
 * Each side keeps its own cursor, **deliberately**:
 * the frontend only runs while the UI is open; sharing the kernel cursor would flood the user with historical reminders after three days closed.
 */

import type { RemindEvent } from "@quipulo/core/notify/types";
import type { I18n } from "@quipulo/i18n";
import { formatRemindMessage } from "@quipulo/core/notify/format";
import { advanceCursor, dueEvents } from "@quipulo/core/notify/scan";
import { zhI18n } from "@quipulo/i18n";

export interface ReminderRow {
    id: string;
    title: string | null;
    remind: string | null;
    due: string | null;
    pri: string | null;
    lst: string | null;
}

export interface ReminderRunnerDeps {
    /** Current time, `yyyyMMddHHmm` */
    now: () => string;
    /** Read cursor (the frontend's own) */
    readCursor: () => string | null;
    writeCursor: (cursor: string) => void;
    /** Load reminder candidates (shared views/query.remindCandidatesSql) */
    loadCandidates: () => Promise<ReminderRow[]>;
    /** In-app SiYuan toast */
    toast: (message: string) => void;
    /** Desktop notification (may be unauthorized / unsupported) */
    notifyDesktop: (title: string, body: string) => void;
    /** Whether to show notifications this run (users can disable them in settings) */
    wantsInApp: () => boolean;
    wantsDesktop: () => boolean;
    /** Current locale; defaults to Chinese when omitted */
    i18n?: I18n;
}

export interface RunnerResult {
    fired: number;
    cursor: string;
}

/**
 * Run one scan. **Returns how many fired + the new cursor** for logs and tests.
 *
 * On first run (no cursor) set the cursor to now — otherwise opening the UI
 * would burst out all historical reminders at once.
 */
export async function runReminderScan(deps: ReminderRunnerDeps): Promise<RunnerResult> {
    const now = deps.now();
    const stored = deps.readCursor();
    if (!stored) {
        deps.writeCursor(now);
        return { fired: 0, cursor: now };
    }

    let rows: ReminderRow[];
    try {
        rows = await deps.loadCandidates();
    } catch {
        return { fired: 0, cursor: stored };
    }

    // Feed directly into the shared dueEvents — don't write another parser; that's where drift starts
    const tasks = rows.map(r => ({
        id: r.id,
        title: (r.title ?? "").trim(),
        remind: (r.remind ?? "").trim(),
        due: (r.due ?? "").trim(),
        pri: (r.pri ?? "").trim(),
        list: (r.lst ?? "").trim(),
    }));

    const i18n = deps.i18n ?? zhI18n;
    const events = dueEvents(tasks, now, stored);
    for (const ev of events) {
        const msg = formatRemindMessage(ev, i18n);
        if (deps.wantsInApp()) {
            deps.toast(msg);
        }
        if (deps.wantsDesktop()) {
            deps.notifyDesktop(ev.title || i18n.t("reminder.defaultTitle"), msg);
        }
    }

    // Advance the cursor to the **latest time actually fired**, not now — using now on clock rollback would permanently skip reminders
    const cursor = advanceCursor(stored, events);
    if (cursor !== stored) {
        deps.writeCursor(cursor);
    }
    return { fired: events.length, cursor };
}

export type { RemindEvent };
