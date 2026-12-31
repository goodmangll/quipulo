/**
 * Delayed task deletion + undo toast:
 * optimistically remove from the store first; during the grace period "Undo" cancels the deletion (the task returns to the list after store reconciliation);
 * only after the timeout does it really call kernel removeTask; if the kernel fails, roll back and prompt to retry.
 */
import type { I18n } from "@quipulo/i18n";
import type { TaskStore } from "../store/taskStore";
import type { ViewHost } from "./host";
import type { ViewTask } from "./model";
import { showActionToast } from "./ActionToast";

export function deleteTasksWithUndo(
    tasks: ViewTask[],
    store: TaskStore,
    host: ViewHost,
    i18n: I18n,
    timeoutMs = 5000,
): void {
    if (tasks.length === 0) {
        return;
    }
    const { t } = i18n;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    let resolveWait: (() => void) | null = null;
    let rejectWait: ((e: unknown) => void) | null = null;
    const wait = new Promise<void>((resolve, reject) => {
        resolveWait = resolve;
        rejectWait = reject;
    });
    const run = (): void => {
        void Promise.all(tasks.map(async tk => host.removeTask(tk.id))).then(() => {
            if (!settled) {
                settled = true;
                resolveWait?.();
            }
        }).catch((e: unknown) => {
            if (settled) {
                return;
            }
            settled = true;
            showActionToast(
                t("toast.deleteFailed"),
                t("action.retry"),
                () => { run(); },
            );
            rejectWait?.(e);
        });
    };
    timer = setTimeout(() => { timer = null; run(); }, timeoutMs);
    const message = tasks.length === 1
        ? t("toast.deleted", { title: tasks[0].title || t("list.unnamed") })
        : t("toast.deletedCount", { count: tasks.length });
    showActionToast(message, t("action.undo"), () => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
        if (!settled) {
            settled = true;
            for (const task of tasks) {
                store.cancelPending(task.id);
            }
            resolveWait?.();
        }
    }, timeoutMs);
    for (const task of tasks) {
        void store.mutate(task.id, null, async () => wait);
    }
}
