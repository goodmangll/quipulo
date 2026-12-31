/**
 * Agent tool handlers: orchestration over shared Quipulo domain/client code only.
 *
 * Every mutation reuses `taskOps` (create task, toggle done + recurrence) so an Agent call
 * has the same semantics as the UI. Agent-only concerns live here: compact structured
 * outputs, strict input validation, stable error messages, and safe defaults.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { QuipuloSettings } from "../settings";
import type { TaskDetail, TaskSummary } from "./mapping";
import type { SqlTaskRow } from "./sql";
import type { AgentCapabilityHandler, AgentLoggerLike } from "./types";
import { ATTR } from "@quipulo/core/model/attrs";
import { cleanDocBody } from "@quipulo/core/model/body";
import { newTaskAttrs } from "@quipulo/core/model/newTask";
import { callKernel, getBlockAttrs, getTaskTitle, runSql, setBlockAttrs } from "@quipulo/siyuan-client/api/blocks";
import { childTaskProgress, docInfoOf, openNotebooks, TASK_NOTEBOOK } from "@quipulo/siyuan-client/api/views";
import { buildGenerateDeps, createTaskDoc, toggleTaskDone } from "@quipulo/siyuan-client/taskOps";
import { resolveDefaultTaskLocation } from "../plugin/taskNotebook";
import { fail, isToolError, messageOf } from "./errors";
import {
    asObject, assertAllowedKeys, assertUpdateShape, ID_ACTION_KEYS, parseCreateInput, parseGetInput, parseListInput,
    parseListListsInput, parseTaskId, parseUpdateFields, requireAction,
} from "./input";
import { attrsFromSqlRow, toTaskDetail, toTaskSummary } from "./mapping";
import { buildListSql, INBOX_OPEN_SQL, LISTS_SQL } from "./sql";

export interface ReadHandlerDeps {
    now?: () => Date;
    logger?: AgentLoggerLike;
}

export interface WriteHandlerDeps {
    now?: () => Date;
    logger?: AgentLoggerLike;
    loadSettings: () => Promise<QuipuloSettings>;
    saveSettings: (settings: QuipuloSettings) => Promise<void>;
}

interface LoadedTask {
    id: string;
    title: string;
    attrs: Record<string, string>;
}

/** Run a kernel/domain operation, logging raw details while exposing only a stable code + context. */
async function runKernel<T>(
    logger: AgentLoggerLike | undefined,
    code: string,
    context: string,
    op: () => Promise<T>,
): Promise<T> {
    try {
        return await op();
    } catch (error) {
        if (isToolError(error)) {
            throw error;
        }
        logger?.warn?.(`[Quipulo] ${context}: ${messageOf(error)}`);
        fail(code, context);
    }
}

async function loadTask(id: string, logger: AgentLoggerLike | undefined): Promise<LoadedTask> {
    const attrs = await runKernel(logger, "kernel_read_failed", "Could not read task attributes", async () => getBlockAttrs(id));
    const info = await docInfoOf(id);
    if ((attrs[ATTR.task] ?? "").trim() !== "1") {
        if (!info) {
            if (Object.keys(attrs).length === 0) {
                fail("task_not_found", `No document found with id "${id}".`, "Use action=\"list\" to find valid task ids.");
            }
            fail("kernel_read_failed", "Could not read task document metadata.");
        }
        fail("not_a_task", `Document "${id}" is not a Quipulo task.`, "Use action=\"list\" to find task ids.");
    }
    if (!info) {
        fail("kernel_read_failed", "Could not read task document metadata.");
    }
    return { id, title: info.title, attrs };
}

function failTaskOp(code: string | undefined, action: string): never {
    if (code === "notebook-unavailable") {
        fail("task_notebook_unavailable", `The default task notebook is unavailable while trying to ${action} the task.`, `Open Quipulo settings and choose an open default task notebook (or create a notebook named "${TASK_NOTEBOOK}").`);
    }
    if (code === "parent-doc-unavailable") {
        fail("default_location_unavailable", `The default parent document configured in Quipulo settings is unavailable while trying to ${action} the task.`, "Fix or clear the default parent document in Quipulo settings.");
    }
    if (code === "parent-doc-move-failed") {
        fail("task_write_failed", `Could not ${action} the task: moving it under the default parent document failed.`);
    }
    if (code === "create-failed") {
        fail("task_write_failed", `Could not ${action} the task document in SiYuan.`);
    }
    fail("task_write_failed", `Could not ${action} the task.`);
}

export function createReadHandler(deps: ReadHandlerDeps = {}): AgentCapabilityHandler {
    const logger = deps.logger;
    return async (raw) => {
        const input = asObject(raw);
        const action = requireAction(input, "read");

        if (action === "list") {
            const filters = parseListInput(input);
            const rows = await runKernel(logger, "kernel_read_failed", "Could not query tasks", async () =>
                runSql<SqlTaskRow>(buildListSql(filters)));
            const hasMore = rows.length > filters.limit;
            const tasks: TaskSummary[] = rows.slice(0, filters.limit).map(row =>
                toTaskSummary(row.id, row.title, attrsFromSqlRow(row)));
            return {
                action: "list",
                tasks,
                hasMore,
                nextOffset: hasMore ? filters.offset + filters.limit : null,
            };
        }

        if (action === "get") {
            const { id, includeBody } = parseGetInput(input);
            const loaded = await loadTask(id, logger);
            const progress = await childTaskProgress(id).catch(() => ({ done: 0, total: 0 }));
            const detail: TaskDetail = toTaskDetail(id, loaded.title, loaded.attrs, progress);
            if (includeBody) {
                const exported = await runKernel(logger, "kernel_read_failed", "Could not read task body", async () =>
                    callKernel<{ content?: string }>("/api/export/exportMdContent", { id }));
                detail.body = cleanDocBody(typeof exported?.content === "string" ? exported.content : "", loaded.title).trim();
            }
            return { action: "get", task: detail };
        }

        parseListListsInput(input);
        const lists = await runKernel(logger, "kernel_read_failed", "Could not list task lists", async () =>
            runSql<{ name: string; openTasks: number | string | null }>(LISTS_SQL));
        const inbox = await runKernel(logger, "kernel_read_failed", "Could not count Inbox tasks", async () =>
            runSql<{ c: number | string | null }>(INBOX_OPEN_SQL));
        return {
            action: "list_lists",
            lists: lists.map(row => ({ name: String(row.name ?? ""), openTasks: Number(row.openTasks ?? 0) || 0 })),
            inboxOpenTasks: Number(inbox[0]?.c ?? 0) || 0,
        };
    };
}

export function createWriteHandler(deps: WriteHandlerDeps): AgentCapabilityHandler {
    const now = deps.now ?? (() => new Date());
    const logger = deps.logger;
    const taskLocks = new Map<string, Promise<unknown>>();

    /** Serialize mutations per task id so concurrent complete/update calls cannot race. */
    async function withTaskLock<T>(id: string, op: () => Promise<T>): Promise<T> {
        const previous = taskLocks.get(id) ?? Promise.resolve();
        const current = previous.catch(() => undefined).then(op);
        taskLocks.set(id, current);
        try {
            return await current;
        } finally {
            if (taskLocks.get(id) === current) {
                taskLocks.delete(id);
            }
        }
    }

    async function requireWritesEnabled(): Promise<QuipuloSettings> {
        const settings = await runKernel(logger, "settings_read_failed", "Could not read Quipulo settings", async () => deps.loadSettings());
        if (settings.agentAllowWrites !== true) {
            fail("write_disabled", "Task writes are disabled in Quipulo settings.", "Enable \"Allow agents to modify tasks\" in Quipulo settings, or use Quipulo tasks (read).");
        }
        return settings;
    }

    async function create(input: Record<string, unknown>, settings: QuipuloSettings, moment: Date): Promise<unknown> {
        const newTask: NewTask = parseCreateInput(input, moment);
        // Re-read live settings before persisting a derived notebook id: never overwrite a
        // concurrent settings change (especially turning agent writes back off).
        const saveDerived = async (next: QuipuloSettings): Promise<void> => {
            const live = await deps.loadSettings();
            await deps.saveSettings({ ...live, taskNotebookId: live.taskNotebookId || next.taskNotebookId || "" });
        };
        const location = await runKernel(logger, "task_create_failed", "Could not resolve the default task location", async () =>
            resolveDefaultTaskLocation(settings, {
                openNotebooks,
                docInfo: docInfoOf,
                save: saveDerived,
            }));
        if (location.error === "parent-doc-unavailable") {
            fail("default_location_unavailable", "The default parent document configured in Quipulo settings is unavailable.", "Fix or clear the default parent document in Quipulo settings.");
        }
        if (location.error === "parent-notebook-mismatch") {
            fail("default_location_unavailable", "The default parent document is not inside the configured default task notebook.", "Fix the default task location in Quipulo settings.");
        }
        if (!location.notebookId) {
            fail("task_notebook_unavailable", `No default task notebook is configured and no notebook named "${TASK_NOTEBOOK}" was found.`, "Choose a default task notebook in Quipulo settings, or create a notebook with the default task notebook name.");
        }
        const result = await runKernel(logger, "task_create_failed", "Could not create the task", async () =>
            createTaskDoc(newTask, { notebook: location.notebookId, parentDocId: location.parentDocId }));
        if (!result.ok || !result.id) {
            failTaskOp(result.code, "create");
        }
        const info = await docInfoOf(result.id);
        if (!info) {
            logger?.warn?.(`[Quipulo] could not read created task metadata for ${result.id}; returning requested title`);
        }
        const attrs = newTaskAttrs(newTask);
        return {
            action: "create",
            task: toTaskSummary(result.id, info?.title || newTask.title, attrs),
        };
    }

    async function update(input: Record<string, unknown>, moment: Date): Promise<unknown> {
        const id = assertUpdateShape(input);
        return withTaskLock(id, async () => {
            const loaded = await loadTask(id, logger);
            const updateFields = parseUpdateFields(input, {
                due: (loaded.attrs[ATTR.due] ?? "").trim() || null,
                start: (loaded.attrs[ATTR.start] ?? "").trim() || null,
                remind: loaded.attrs[ATTR.remind] ?? "",
            }, moment);

            if (updateFields.touchedKeys.length > 0) {
                await runKernel(logger, "task_update_failed", "Could not update task attributes", async () =>
                    setBlockAttrs(id, updateFields.attrsPatch));
            }
            if (updateFields.title !== undefined) {
                try {
                    await callKernel("/api/filetree/renameDocByID", { id, title: updateFields.title });
                } catch (error) {
                    logger?.warn?.(`[Quipulo] Could not rename task: ${messageOf(error)}`);
                    if (updateFields.touchedKeys.length > 0) {
                        const inverse: Record<string, string> = {};
                        for (const key of updateFields.touchedKeys) {
                            inverse[key] = loaded.attrs[key] ?? "";
                        }
                        try {
                            await setBlockAttrs(id, inverse);
                        } catch (rollbackError) {
                            logger?.warn?.(`[Quipulo] Task update rollback failed: ${messageOf(rollbackError)}`);
                            fail("task_update_failed", "Could not rename the task; rolling back changed attributes also failed.");
                        }
                    }
                    fail("task_update_failed", "Could not rename the task.");
                }
            }

            const merged: Record<string, string> = { ...loaded.attrs };
            for (const [key, value] of Object.entries(updateFields.attrsPatch)) {
                if (value === "") {
                    delete merged[key];
                } else {
                    merged[key] = value;
                }
            }
            return {
                action: "update",
                task: toTaskSummary(id, updateFields.title ?? loaded.title, merged),
            };
        });
    }

    async function complete(input: Record<string, unknown>): Promise<unknown> {
        assertAllowedKeys(input, ID_ACTION_KEYS, "complete");
        const id = parseTaskId(input.id);
        return withTaskLock(id, async () => {
            const loaded = await loadTask(id, logger);
            if ((loaded.attrs[ATTR.done] ?? "").trim() !== "") {
                return { action: "complete", taskId: id, status: "done", changed: false, nextTaskId: null };
            }

            const genState: { error: string | null } = { error: null };
            // Read the title from the in-memory block info, not SQL (SQL index lags ~2.5s after creation).
            const generation = buildGenerateDeps(now);
            generation.onError = (detail: string) => {
                genState.error = detail;
                logger?.warn?.(`[Quipulo] Recurring task generation failed: ${detail}`);
            };
            generation.readTitle = async (taskId: string): Promise<string> => {
                try {
                    const info = await callKernel<{ rootTitle?: string }>("/api/block/getBlockInfo", { id: taskId });
                    const title = (info?.rootTitle ?? "").trim();
                    if (title) {
                        return title;
                    }
                } catch {
                    // Fall back to the existing SQL-backed title reader.
                }
                return getTaskTitle(taskId).catch(() => "");
            };

            const result = await runKernel(logger, "task_update_failed", "Could not complete the task", async () =>
                toggleTaskDone(id, { now, generateDeps: generation }));
            if (!result.ok) {
                failTaskOp(result.code, "complete");
            }
            const response: Record<string, unknown> = {
                action: "complete",
                taskId: id,
                status: "done",
                changed: true,
                nextTaskId: result.id ?? null,
            };
            if (genState.error !== null && !result.id) {
                response.warning = "The task was completed, but the next recurring task could not be generated.";
            }
            return response;
        });
    }

    async function reopen(input: Record<string, unknown>): Promise<unknown> {
        assertAllowedKeys(input, ID_ACTION_KEYS, "reopen");
        const id = parseTaskId(input.id);
        return withTaskLock(id, async () => {
            const loaded = await loadTask(id, logger);
            if ((loaded.attrs[ATTR.done] ?? "").trim() === "") {
                return { action: "reopen", taskId: id, status: "open", changed: false };
            }
            const result = await runKernel(logger, "task_update_failed", "Could not reopen the task", async () =>
                toggleTaskDone(id, { now }));
            if (!result.ok) {
                failTaskOp(result.code, "reopen");
            }
            return { action: "reopen", taskId: id, status: "open", changed: true };
        });
    }

    return async (raw) => {
        const input = asObject(raw);
        const action = requireAction(input, "write");
        const settings = await requireWritesEnabled();
        const moment = now();
        switch (action) {
            case "create":
                return create(input, settings, moment);
            case "update":
                return update(input, moment);
            case "complete":
                return complete(input);
            case "reopen":
                return reopen(input);
        }
    };
}
