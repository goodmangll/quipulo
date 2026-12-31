/**
 * Front-end reminder scan daemon.
 *
 * Why there's also a front-end copy: the kernel one (`kernel.ts`) can only send webhooks,
 * because it runs in goja with **no DOM**, so it can't show SiYuan toasts or desktop notifications.
 * Separate cursors are deliberate — the front end doesn't run while the UI is closed,
 * and sharing the kernel cursor would flood the user with stale reminders after reopening from three days off.
 */

import type { I18n } from "@quipulo/i18n";
import { toDateTimeStr } from "@quipulo/core/model/date";
import { runSql } from "@quipulo/siyuan-client/api/blocks";
import { runReminderScan } from "@quipulo/ui/panel/reminderRunner";
import { remindCandidatesSql } from "@quipulo/ui/views/query";

const CURSOR_KEY = "quipulo-remind-cursor";
const INTERVAL_MS = 60_000;

export interface ReminderDaemonDeps {
    /** The two switches from settings */
    wantsInApp: () => boolean;
    wantsDesktop: () => boolean;
    /** Show an in-SiYuan toast */
    toast: (message: string) => void;
    /** Desktop notification (implementation silently drops it when not permitted) */
    notifyDesktop: (title: string, body: string) => void;
    /** Current locale (reminder body / desktop title) */
    i18n?: I18n;
    /** Log an error (console by default) */
    log?: (message: string) => void;
    intervalMs?: number;
}

export interface ReminderDaemon {
    start: () => void;
    stop: () => void;
    /** Run once now (for tests and right after the UI opens) */
    tickNow: () => Promise<void>;
}

export function createReminderDaemon(deps: ReminderDaemonDeps): ReminderDaemon {
    // Runtime log on the kernel side: console is the only visible channel in SiYuan. This records
    // **normal operation** ("front end fired N reminders"), not warnings, so use log, not warn.
    // eslint-disable-next-line no-console
    const log = deps.log ?? ((m: string) => console.log(m));
    let timer: number | null = null;

    const tick = async (): Promise<void> => {
        try {
            const r = await runReminderScan({
                now: () => toDateTimeStr(new Date()),
                readCursor: () => window.localStorage.getItem(CURSOR_KEY),
                writeCursor: c => window.localStorage.setItem(CURSOR_KEY, c),
                loadCandidates: async () => {
                    const rows = await runSql<{
                        id: string; title: string | null; remind: string | null;
                        due: string | null; pri: string | null; lst: string | null;
                    }>(remindCandidatesSql());
                    return rows.map(x => ({
                        id: x.id, title: x.title, remind: x.remind,
                        due: x.due, pri: x.pri, lst: x.lst,
                    }));
                },
                toast: deps.toast,
                notifyDesktop: deps.notifyDesktop,
                wantsInApp: deps.wantsInApp,
                wantsDesktop: deps.wantsDesktop,
                i18n: deps.i18n,
            });
            if (r.fired > 0) {
                // i18n-exempt: developer log, not user-visible UI
                log(`[Quipulo] frontend fired ${r.fired} reminders, cursor=${r.cursor}`);
            }
        } catch (e) {
            // i18n-exempt: developer log
            log(`[Quipulo] reminder scan failed: ${String((e as Error)?.message ?? e)}`);
        }
    };

    return {
        start() {
            if (timer !== null) {
                return;
            }
            void tick();
            timer = window.setInterval(() => { void tick(); }, deps.intervalMs ?? INTERVAL_MS);
        },
        stop() {
            if (timer !== null) {
                window.clearInterval(timer);
                timer = null;
            }
        },
        tickNow: tick,
    };
}

/**
 * Desktop notification.
 *
 * Permission must be requested inside a **user gesture**; this only sends when already
 * granted — otherwise the browser drops it silently and it looks like "setting is on but no
 * notifications", which is very hard to diagnose.
 */
export function notifyDesktop(title: string, body: string): void {
    try {
        const N = (window as unknown as { Notification?: typeof Notification }).Notification;
        if (!N || N.permission !== "granted") {
            return;
        }
        void new N(title, { body, tag: `quipulo-${body.slice(0, 24)}` });
    } catch {
        /* A notification failure must not affect other channels */
    }
}
