import type { SqlTaskRow } from "../../src/agent/sql";
import type { QuipuloSettings } from "../../src/settings";
import { ATTR } from "@quipulo/core/model/attrs";
import { setTransport } from "@quipulo/siyuan-client/api/blocks";
import { TASK_NOTEBOOK } from "@quipulo/siyuan-client/api/views";
import { beforeEach, describe, expect, it } from "vitest";
import { INBOX_OPEN_SQL, LISTS_SQL } from "../../src/agent/sql";
import { createReadHandler, createWriteHandler } from "../../src/agent/tools";
import { DEFAULT_SETTINGS } from "../../src/settings";

const NOW = new Date(2026, 8, 25, 10, 0);

interface FakeDoc {
    id: string;
    title: string;
    attrs: Record<string, string>;
    body: string;
    box: string;
}

let docs: Map<string, FakeDoc>;
let sqlHandler: (stmt: string) => unknown[];
let notebooks: { id: string; name: string; closed?: boolean }[];
let savedSettings: QuipuloSettings[];
let renameFails: boolean;
let failCreate: boolean;
let failGetAttrs: boolean;
let failSecondAttrSet: boolean;
let attrSetCalls: number;
let nextSeq: number;

function putDoc(id: string, title: string, attrs: Record<string, string> = {}, body = ""): FakeDoc {
    const doc: FakeDoc = { id, title, attrs: { ...attrs }, body, box: "NB1" };
    docs.set(id, doc);
    return doc;
}

async function errorOf(result: unknown): Promise<Error> {
    try {
        await result;
    } catch (error) {
        return error as Error;
    }
    throw new Error("expected rejection");
}

function installFakeTransport(): void {
    setTransport(async (url, data = {}) => {
        switch (url) {
            case "/api/query/sql":
                return { code: 0, data: sqlHandler(String(data.stmt ?? "")) };
            case "/api/attr/getBlockAttrs": {
                if (failGetAttrs) {
                    throw new Error("transport down /api/attr/getBlockAttrs");
                }
                const doc = docs.get(String(data.id));
                return { code: 0, data: doc ? { ...doc.attrs } : {} };
            }
            case "/api/attr/setBlockAttrs": {
                attrSetCalls += 1;
                if (failSecondAttrSet && attrSetCalls === 2) {
                    return { code: -1, msg: "set failed /api/attr/setBlockAttrs" };
                }
                const doc = docs.get(String(data.id));
                if (!doc) {
                    return { code: -1, msg: "block not found" };
                }
                const attrs = (data.attrs ?? {}) as Record<string, string>;
                for (const [key, value] of Object.entries(attrs)) {
                    if (value === "") {
                        delete doc.attrs[key];
                    } else {
                        doc.attrs[key] = value;
                    }
                }
                return { code: 0, data: null };
            }
            case "/api/block/getBlockInfo": {
                const doc = docs.get(String(data.id));
                if (!doc) {
                    return { code: 0, data: {} };
                }
                return { code: 0, data: { box: doc.box, path: `/${doc.id}.sy`, rootTitle: doc.title } };
            }
            case "/api/filetree/renameDocByID": {
                if (renameFails) {
                    return { code: -1, msg: "rename failed" };
                }
                const doc = docs.get(String(data.id));
                if (!doc) {
                    return { code: -1, msg: "block not found" };
                }
                doc.title = String(data.title ?? "");
                return { code: 0, data: null };
            }
            case "/api/export/exportMdContent": {
                const doc = docs.get(String(data.id));
                return { code: 0, data: { content: doc?.body ?? "" } };
            }
            case "/api/notebook/lsNotebooks":
                return { code: 0, data: { notebooks: notebooks.map(n => ({ ...n })) } };
            case "/api/filetree/createDocWithMd": {
                if (failCreate) {
                    return { code: -1, msg: "create failed at /api/filetree/createDocWithMd" };
                }
                nextSeq += 1;
                const id = `TASK${1000 + nextSeq}`;
                const rawPath = String(data.path ?? "");
                const title = rawPath.replace(/^\//, "");
                putDoc(id, title, {}, String(data.markdown ?? ""));
                const doc = docs.get(id)!;
                doc.box = String(data.notebook ?? "NB1");
                return { code: 0, data: id };
            }
            default:
                return { code: -1, msg: `unexpected transport call: ${url}` };
        }
    });
}

function settings(overrides: Partial<QuipuloSettings> = {}): QuipuloSettings {
    return { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", agentAllowWrites: true, ...overrides };
}

function writeHandler(overrides: Partial<QuipuloSettings> = {}) {
    let current = settings(overrides);
    return {
        handler: createWriteHandler({
            now: () => NOW,
            loadSettings: async () => ({ ...current }),
            saveSettings: async (s) => {
                savedSettings.push(s);
                current = s;
            },
        }),
        setSettings: (next: Partial<QuipuloSettings>) => {
            current = { ...current, ...next };
        },
    };
}

beforeEach(() => {
    docs = new Map();
    sqlHandler = () => [];
    notebooks = [
        { id: "NB1", name: "Work", closed: false },
        { id: "NB2", name: "Other", closed: false },
    ];
    savedSettings = [];
    renameFails = false;
    failCreate = false;
    failGetAttrs = false;
    failSecondAttrSet = false;
    attrSetCalls = 0;
    nextSeq = 0;
    installFakeTransport();
});

describe("tasks_read handler", () => {
    const read = createReadHandler({ now: () => NOW });

    it("lists tasks with filters, compact mapping, and pagination", async () => {
        let seenSql = "";
        const rows: SqlTaskRow[] = [
            {
                id: "TASK0001", title: "First", hpath: "/First", pri: "1", due: "202609251430", start: null, remind: null,
                repeat: "FREQ=DAILY", lst: "Work", done: null, pin: null, abandoned: null, tags: "a,b",
            },
            {
                id: "TASK0002", title: "Second", hpath: "/Second", pri: "2", due: null, start: null, remind: null,
                repeat: null, lst: "Work", done: "202609241000", pin: null, abandoned: null, tags: null,
            },
        ];
        sqlHandler = (stmt) => {
            seenSql = stmt;
            return rows;
        };
        const result = await read({ action: "list", listName: "Work", priority: "high", limit: 1 }) as {
            action: string; tasks: unknown[]; hasMore: boolean; nextOffset: number | null;
        };
        expect(seenSql).toContain("limit 2 offset 0");
        expect(seenSql).toContain(`name='${ATTR.list}') = 'Work'`);
        expect(result).toEqual({
            action: "list",
            tasks: [{
                id: "TASK0001",
                title: "First",
                status: "open",
                due: "2026-09-25T14:30",
                start: null,
                priority: "high",
                listName: "Work",
                repeat: "daily",
                tags: ["a", "b"],
            }],
            hasMore: true,
            nextOffset: 1,
        });
    });

    it("gets task details, includes body on demand, and reports progress", async () => {
        putDoc("TASK0001", "Write report", {
            [ATTR.task]: "1",
            [ATTR.due]: "20260925",
            [ATTR.pri]: "2",
            [ATTR.list]: "Work",
            [ATTR.remind]: "202609250900",
            [ATTR.pin]: "1",
        }, "---\ntitle: Write report\n---\n\n# Write report\n\nBody line\n");
        sqlHandler = () => [{ hpath: "/Write report" }];
        const result = await read({ action: "get", id: "TASK0001", includeBody: true }) as {
            action: string; task: Record<string, unknown>;
        };
        expect(result.action).toBe("get");
        expect(result.task).toMatchObject({
            id: "TASK0001",
            title: "Write report",
            status: "open",
            due: "2026-09-25",
            priority: "medium",
            listName: "Work",
            reminders: ["2026-09-25T09:00"],
            pinned: true,
            subtaskProgress: { done: 0, total: 0 },
            body: "Body line",
        });
        const withoutBody = await read({ action: "get", id: "TASK0001" });
        expect("body" in (withoutBody as { task: Record<string, unknown> }).task).toBe(false);
    });

    it("rejects missing, non-task, and malformed ids", async () => {
        await expect(read({ action: "get", id: "MISSING01" })).rejects.toThrow(/task_not_found/);
        putDoc("NOTE0001", "Visible note", {});
        await expect(read({ action: "get", id: "NOTE0001" })).rejects.toThrow(/not_a_task/);
        await expect(read({ action: "get", id: "bad'id" })).rejects.toThrow(/invalid_input/);
        await expect(read({ action: "list", limit: 1000 })).rejects.toThrow(/invalid_input/);
        await expect(read({ action: "get", id: "TASK0001", status: "open" })).rejects.toThrow(/Unknown field/);
    });

    it("lists lists and Inbox open counts", async () => {
        sqlHandler = (stmt) => {
            if (stmt === LISTS_SQL) {
                return [{ name: "Work", openTasks: 3 }, { name: "Empty", openTasks: "0" }];
            }
            if (stmt === INBOX_OPEN_SQL) {
                return [{ c: 2 }];
            }
            return [];
        };
        await expect(read({ action: "list_lists" })).resolves.toEqual({
            action: "list_lists",
            lists: [{ name: "Work", openTasks: 3 }, { name: "Empty", openTasks: 0 }],
            inboxOpenTasks: 2,
        });
        await expect(read({ action: "list_lists", extra: 1 })).rejects.toThrow(/Unknown field/);
    });

    it("maps kernel query failures to a stable error code without leaking raw details", async () => {
        sqlHandler = () => {
            throw new Error("sqlite busy /api/query/sql secret-detail");
        };
        const logs: string[] = [];
        const loggedRead = createReadHandler({ logger: { warn: (m: unknown) => logs.push(String(m)) } });
        const error = await errorOf(loggedRead({ action: "list" }));
        expect(error.message).toBe("kernel_read_failed: Could not query tasks");
        expect(error.message).not.toContain("sqlite");
        expect(logs.some(line => line.includes("secret-detail"))).toBe(true);
    });

    it("distinguishes transport failures from missing tasks", async () => {
        putDoc("TASK0001", "Write report", { [ATTR.task]: "1" });
        failGetAttrs = true;
        const logs: string[] = [];
        const loggedRead = createReadHandler({ logger: { warn: (m: unknown) => logs.push(String(m)) } });
        const error = await errorOf(loggedRead({ action: "get", id: "TASK0001" }));
        expect(error.message).toBe("kernel_read_failed: Could not read task attributes");
        expect(error.message).not.toContain("transport down");
        expect(error.message).not.toContain("task_not_found");
        expect(logs.some(line => line.includes("transport down"))).toBe(true);
    });
});

describe("tasks_write handler", () => {
    it("refuses every write when the setting is disabled or turns off", async () => {
        const disabled = writeHandler({ agentAllowWrites: false });
        await expect(disabled.handler({ action: "create", title: "Nope" })).rejects.toThrow(/write_disabled/);
        expect(savedSettings).toEqual([]);
        expect(docs.size).toBe(0);

        const live = writeHandler({ agentAllowWrites: true });
        live.setSettings({ agentAllowWrites: false });
        await expect(live.handler({ action: "complete", id: "TASK0001" })).rejects.toThrow(/write_disabled/);
    });

    it("creates a task with all fields and normalized repeat", async () => {
        const { handler } = writeHandler();
        const result = await handler({
            action: "create",
            title: "Write report",
            due: "2026-09-25T14:30",
            start: "2026-09-24",
            priority: "high",
            listName: "Work",
            tags: ["#quarter", "work", "quarter"],
            repeat: "daily",
        }) as { action: string; task: Record<string, unknown> };

        expect(result.action).toBe("create");
        expect(result.task).toMatchObject({
            title: "Write report",
            status: "open",
            due: "2026-09-25T14:30",
            start: "2026-09-24",
            priority: "high",
            listName: "Work",
            repeat: "daily",
            tags: ["quarter", "work"],
        });
        const id = String(result.task.id);
        const doc = docs.get(id)!;
        expect(doc.attrs).toMatchObject({
            [ATTR.task]: "1",
            [ATTR.due]: "202609251430",
            [ATTR.start]: "20260924",
            [ATTR.pri]: "1",
            [ATTR.list]: "Work",
            [ATTR.repeat]: "FREQ=DAILY",
            tags: "quarter,work",
        });
        expect(doc.title).toBe("Write report");
    });

    it("resolves and saves an implicit default task notebook", async () => {
        notebooks = [{ id: "NB_DEFAULT", name: TASK_NOTEBOOK, closed: false }];
        const { handler } = writeHandler({ taskNotebookId: "" });
        const result = await handler({ action: "create", title: "Auto bound" }) as { task: { id: string } };
        expect(result.task.id).toBeTruthy();
        expect(savedSettings[savedSettings.length - 1]).toMatchObject({ taskNotebookId: "NB_DEFAULT" });
        expect(docs.get(result.task.id)?.box).toBe("NB_DEFAULT");
    });

    it("fails with an actionable error when no default notebook can be resolved", async () => {
        notebooks = [{ id: "NB1", name: "Work", closed: false }];
        const { handler } = writeHandler({ taskNotebookId: "" });
        await expect(handler({ action: "create", title: "No home" })).rejects.toThrow(/task_notebook_unavailable/);
        await expect(handler({ action: "create", title: "No home" })).rejects.toThrow(/Quipulo settings/);
    });

    it("fails with default_location_unavailable when the configured parent document is gone", async () => {
        const { handler } = writeHandler({ taskParentDocId: "DOC_MISSING" });
        const error = await errorOf(handler({ action: "create", title: "No parent" }));
        expect(error.message).toMatch(/^default_location_unavailable:/);
        expect(error.message).toContain("parent document");
        expect(docs.size).toBe(0);
    });

    it("validates create input before creating", async () => {
        const { handler } = writeHandler();
        await expect(handler({ action: "create" })).rejects.toThrow(/title/);
        await expect(handler({ action: "create", title: "x", due: "2026-02-30" })).rejects.toThrow(/invalid_input/);
        await expect(handler({ action: "create", title: "x", repeat: "hourly" })).rejects.toThrow(/repeat/);
        await expect(handler({ action: "create", title: "x", unknown: 1 })).rejects.toThrow(/Unknown field/);
        expect(docs.size).toBe(0);
    });

    it("updates supplied fields, clears with null/empty values, and anchors repeat to the new due", async () => {
        putDoc("TASK0001", "Old title", {
            [ATTR.task]: "1",
            [ATTR.due]: "20260925",
            [ATTR.start]: "20260924",
            [ATTR.pri]: "1",
            [ATTR.list]: "Old",
            [ATTR.repeat]: "FREQ=DAILY",
            tags: "old",
        });
        const { handler } = writeHandler();
        const result = await handler({
            action: "update",
            id: "TASK0001",
            title: "New title",
            due: "2026-10-08",
            priority: "medium",
            listName: "New list",
            tags: ["a", "b"],
            repeat: "weekly",
        }) as { action: string; task: Record<string, unknown> };
        expect(result.task).toMatchObject({
            id: "TASK0001",
            title: "New title",
            due: "2026-10-08",
            priority: "medium",
            listName: "New list",
            repeat: "weekly",
            tags: ["a", "b"],
        });
        expect(docs.get("TASK0001")?.attrs).toMatchObject({
            [ATTR.due]: "20261008",
            [ATTR.pri]: "2",
            [ATTR.list]: "New list",
            [ATTR.repeat]: "FREQ=WEEKLY;BYDAY=TH",
            tags: "a,b",
        });
        expect(docs.get("TASK0001")?.attrs[ATTR.start]).toBe("20260924");
        expect(docs.get("TASK0001")?.title).toBe("New title");

        const cleared = await handler({
            action: "update",
            id: "TASK0001",
            due: null,
            start: null,
            priority: "none",
            listName: null,
            tags: [],
            repeat: null,
        }) as { task: Record<string, unknown> };
        expect(cleared.task).toMatchObject({
            due: null, start: null, priority: "none", listName: null, repeat: null, tags: [],
        });
        expect(docs.get("TASK0001")?.attrs).toEqual({ [ATTR.task]: "1" });
    });

    it("rolls back attribute changes when the title rename fails", async () => {
        putDoc("TASK0001", "Original title", {
            [ATTR.task]: "1",
            [ATTR.pri]: "1",
            [ATTR.due]: "20260925",
        });
        renameFails = true;
        const { handler } = writeHandler();
        await expect(handler({
            action: "update",
            id: "TASK0001",
            title: "Changed title",
            priority: "low",
            due: "2026-10-01",
        })).rejects.toThrow(/task_update_failed: Could not rename the task/);
        expect(docs.get("TASK0001")?.title).toBe("Original title");
        expect(docs.get("TASK0001")?.attrs).toEqual({
            [ATTR.task]: "1",
            [ATTR.pri]: "1",
            [ATTR.due]: "20260925",
        });
    });

    it("supports title-only update without writing attributes", async () => {
        putDoc("TASK0001", "Old title", { [ATTR.task]: "1", [ATTR.pri]: "1" });
        const { handler } = writeHandler();
        const result = await handler({ action: "update", id: "TASK0001", title: "New title" }) as { task: { title: string } };
        expect(result.task.title).toBe("New title");
        expect(attrSetCalls).toBe(0);
        expect(docs.get("TASK0001")?.title).toBe("New title");
        expect(docs.get("TASK0001")?.attrs).toEqual({ [ATTR.task]: "1", [ATTR.pri]: "1" });
    });

    it("reports rollback failure without leaking transport details", async () => {
        putDoc("TASK0001", "Original title", { [ATTR.task]: "1", [ATTR.pri]: "1" });
        renameFails = true;
        failSecondAttrSet = true;
        const logs: string[] = [];
        const handler = createWriteHandler({
            now: () => NOW,
            logger: { warn: (m: unknown) => logs.push(String(m)) },
            loadSettings: async () => settings(),
            saveSettings: async () => {},
        });
        const error = await errorOf(handler({ action: "update", id: "TASK0001", title: "Changed", priority: "low" }));
        expect(error.message).toBe("task_update_failed: Could not rename the task; rolling back changed attributes also failed.");
        expect(error.message).not.toContain("/api/");
        expect(logs.some(line => line.includes("/api/attr/setBlockAttrs"))).toBe(true);
    });

    it("shifts and clears reminders when update changes or clears due", async () => {
        putDoc("TASK0001", "Reminder task", {
            [ATTR.task]: "1",
            [ATTR.due]: "20260925",
            [ATTR.remind]: "202609240900",
        });
        const { handler } = writeHandler();
        await handler({ action: "update", id: "TASK0001", due: "2026-10-08" });
        expect(docs.get("TASK0001")?.attrs[ATTR.due]).toBe("20261008");
        expect(docs.get("TASK0001")?.attrs[ATTR.remind]).toBe("202610070900");
        await handler({ action: "update", id: "TASK0001", due: null });
        expect(docs.get("TASK0001")?.attrs[ATTR.due]).toBeUndefined();
        expect(docs.get("TASK0001")?.attrs[ATTR.remind]).toBeUndefined();
    });

    it("preserves a concurrent settings flip while auto-binding the default notebook", async () => {
        notebooks = [{ id: "NB_DEFAULT", name: TASK_NOTEBOOK, closed: false }];
        let reads = 0;
        const saved: QuipuloSettings[] = [];
        const handler = createWriteHandler({
            now: () => NOW,
            loadSettings: async () => {
                reads += 1;
                return reads === 1
                    ? { ...DEFAULT_SETTINGS, taskNotebookId: "", agentAllowWrites: true }
                    : { ...DEFAULT_SETTINGS, taskNotebookId: "NB_USER", agentAllowWrites: false };
            },
            saveSettings: async (next) => { saved.push({ ...next }); },
        });
        const result = await handler({ action: "create", title: "Auto bound" }) as { task: { id: string } };
        expect(result.task.id).toBeTruthy();
        expect(reads).toBe(2);
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({ taskNotebookId: "NB_USER", agentAllowWrites: false });
        expect(docs.get(result.task.id)?.box).toBe("NB_DEFAULT");
    });

    it("requires changes and a known task on update", async () => {
        const { handler } = writeHandler();
        await expect(handler({ action: "update", id: "TASK0001" })).rejects.toThrow(/task_not_found/);
        putDoc("NOTE0001", "Note", {});
        await expect(handler({ action: "update", id: "NOTE0001", title: "x" })).rejects.toThrow(/not_a_task/);
        putDoc("TASK0001", "Task", { [ATTR.task]: "1" });
        await expect(handler({ action: "update", id: "TASK0001" })).rejects.toThrow(/at least one field/);
    });

    it("completes idempotently and generates the next recurring instance", async () => {
        putDoc("TASK0001", "Recurring", {
            [ATTR.task]: "1",
            [ATTR.due]: "20260925",
            [ATTR.pri]: "1",
            [ATTR.list]: "Work",
            [ATTR.repeat]: "FREQ=DAILY",
        });
        const { handler } = writeHandler();

        const first = await handler({ action: "complete", id: "TASK0001" }) as {
            action: string; taskId: string; status: string; changed: boolean; nextTaskId: string | null;
        };
        expect(first).toMatchObject({ action: "complete", taskId: "TASK0001", status: "done", changed: true });
        expect(first.nextTaskId).toBeTruthy();
        expect(docs.get("TASK0001")?.attrs[ATTR.done]).toBeTruthy();
        const next = docs.get(first.nextTaskId!)!;
        expect(next.title).toBe("Recurring");
        expect(next.attrs).toMatchObject({
            [ATTR.task]: "1",
            [ATTR.due]: "20260926",
            [ATTR.pri]: "1",
            [ATTR.list]: "Work",
            [ATTR.repeat]: "FREQ=DAILY",
        });

        const afterCount = docs.size;
        const second = await handler({ action: "complete", id: "TASK0001" });
        expect(second).toEqual({
            action: "complete",
            taskId: "TASK0001",
            status: "done",
            changed: false,
            nextTaskId: null,
        });
        expect(docs.size).toBe(afterCount);
    });

    it("warns when completing succeeds but recurring generation fails", async () => {
        putDoc("TASK0001", "Recurring", {
            [ATTR.task]: "1",
            [ATTR.due]: "20260925",
            [ATTR.repeat]: "FREQ=DAILY",
        });
        failCreate = true;
        const logs: string[] = [];
        const handler = createWriteHandler({
            now: () => NOW,
            logger: { warn: (m: unknown) => logs.push(String(m)) },
            loadSettings: async () => settings(),
            saveSettings: async () => {},
        });
        const result = await handler({ action: "complete", id: "TASK0001" }) as {
            changed: boolean; nextTaskId: string | null; warning?: string;
        };
        expect(result.changed).toBe(true);
        expect(result.nextTaskId).toBeNull();
        expect(result.warning).toBe("The task was completed, but the next recurring task could not be generated.");
        expect(result.warning).not.toContain("/api/");
        expect(docs.get("TASK0001")?.attrs[ATTR.done]).toBeTruthy();
        expect(logs.some(line => line.includes("/api/filetree/createDocWithMd"))).toBe(true);
    });

    it("serializes concurrent complete calls per task so only one next instance is generated", async () => {
        putDoc("TASK0001", "Recurring", {
            [ATTR.task]: "1",
            [ATTR.due]: "20260925",
            [ATTR.repeat]: "FREQ=DAILY",
        });
        const { handler } = writeHandler();
        const [first, second] = await Promise.all([
            handler({ action: "complete", id: "TASK0001" }),
            handler({ action: "complete", id: "TASK0001" }),
        ]) as Array<{ changed: boolean; nextTaskId: string | null }>;
        expect([first.changed, second.changed].sort()).toEqual([false, true]);
        expect([first.nextTaskId, second.nextTaskId].filter(Boolean)).toHaveLength(1);
        expect(docs.size).toBe(2);
    });

    it("reopens idempotently and rejects unknown tasks", async () => {
        putDoc("TASK0001", "Done task", {
            [ATTR.task]: "1",
            [ATTR.done]: "202609251000",
        });
        putDoc("TASK0002", "Open task", { [ATTR.task]: "1" });
        const { handler } = writeHandler();
        await expect(handler({ action: "reopen", id: "TASK0001" })).resolves.toEqual({
            action: "reopen", taskId: "TASK0001", status: "open", changed: true,
        });
        expect(docs.get("TASK0001")?.attrs[ATTR.done]).toBeUndefined();
        await expect(handler({ action: "reopen", id: "TASK0001" })).resolves.toEqual({
            action: "reopen", taskId: "TASK0001", status: "open", changed: false,
        });
        await expect(handler({ action: "reopen", id: "TASK0002" })).resolves.toMatchObject({ changed: false });
        await expect(handler({ action: "reopen", id: "MISSING01" })).rejects.toThrow(/task_not_found/);
        await expect(handler({ action: "complete", id: "TASK0001", force: true })).rejects.toThrow(/Unknown field/);
    });
});
