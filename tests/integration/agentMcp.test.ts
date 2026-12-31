import { ATTR } from "@quipulo/core/model/attrs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { describeKernelTarget, failIfKernelRequired, kernelTarget } from "../support/kernelTarget";

/**
 * Real MCP end-to-end verification for Quipulo's kernel Agent capabilities.
 *
 * Requires the current plugin to be installed and enabled in the target workspace
 * (CI/local sandbox: build the plugin and run `node scripts/link.mjs` first).
 * Verifies default read-only exposure, settings-driven write registration, the MCP wire
 * path (`/mcp` tools/list + tools/call), and real task attribute outcomes.
 */
const target = kernelTarget();
const API = target.api ?? "";
const TOKEN = target.token ?? "";
const PREFIX = "__quipulo_agent__";
const SETTINGS_PATH = "data/storage/petal/siyuan-plugin-quipulo/settings.json";
vi.setConfig({ testTimeout: 60_000 });

const authHeaders: Record<string, string> = {
    "Authorization": `Token ${TOKEN}`,
    "Content-Type": "application/json",
};

let reachable = false;
let pluginReady = false;
let sessionId = "";
let requestId = 1;
let initialSettings: { existed: boolean; text: string | null } = { existed: false, text: null };
let initialExposure: { overrides?: Record<string, string> } | null = null;
let exposureCapabilityId = "";
let readToolName = "";
let writeToolName = "";
const created: string[] = [];

async function kernel<T>(url: string, data?: Record<string, unknown>): Promise<T> {
    const res = await fetch(API + url, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify(data ?? {}),
    });
    const body = await res.json() as { code?: number; msg?: string; data?: T };
    if (body.code !== 0) {
        throw new Error(`${url} failed code=${body.code} ${body.msg ?? ""}`);
    }
    return body.data as T;
}

async function readSettings(): Promise<{ existed: boolean; text: string | null }> {
    const res = await fetch(`${API}/api/file/getFile`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ path: SETTINGS_PATH }),
    });
    const text = await res.text();
    if (res.status === 200) {
        return { existed: true, text };
    }
    try {
        const body = JSON.parse(text) as { code?: number };
        if (body.code === 404) {
            return { existed: false, text: null };
        }
    } catch {
        // fall through
    }
    throw new Error(`Reading plugin settings failed: HTTP ${res.status} ${text.slice(0, 200)}`);
}

async function writeSettings(settings: unknown): Promise<void> {
    const body = new FormData();
    body.append("path", SETTINGS_PATH);
    body.append("file", new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" }), "settings.json");
    const res = await fetch(`${API}/api/file/putFile`, { method: "POST", headers: { Authorization: `Token ${TOKEN}` }, body });
    const json = await res.json() as { code?: number; msg?: string };
    if (json.code !== 0) {
        throw new Error(`putFile failed: ${json.msg ?? json.code}`);
    }
}

async function removeSettings(): Promise<void> {
    await fetch(`${API}/api/file/removeFile`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ path: SETTINGS_PATH }),
    });
}

function baseSettingsObject(): Record<string, unknown> {
    if (!initialSettings.text) {
        return {};
    }
    try {
        const parsed = JSON.parse(initialSettings.text) as unknown;
        return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : {};
    } catch {
        return {};
    }
}

async function parseMcpResponse(res: Response): Promise<{ result?: unknown; error?: unknown }> {
    const contentType = res.headers.get("content-type") ?? "";
    const text = await res.text();
    if (contentType.includes("text/event-stream")) {
        let payload: { result?: unknown; error?: unknown } = {};
        let dataLines: string[] = [];
        const flush = (): void => {
            if (dataLines.length === 0) {
                return;
            }
            const raw = dataLines.join("\n");
            dataLines = [];
            try {
                const parsed = JSON.parse(raw) as { result?: unknown; error?: unknown };
                if (parsed.result !== undefined || parsed.error !== undefined) {
                    payload = parsed;
                }
            } catch {
                // Ignore malformed event chunks; keep the last valid response.
            }
        };
        for (const line of text.split(/\r?\n/)) {
            if (line === "") {
                flush();
            } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).replace(/^ /, ""));
            }
        }
        flush();
        return payload;
    }
    return JSON.parse(text) as { result?: unknown; error?: unknown };
}

async function mcp(method: string, params?: Record<string, unknown>): Promise<{ result?: unknown; error?: unknown; sid?: string | null }> {
    const headers: Record<string, string> = {
        "Authorization": `Token ${TOKEN}`,
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    };
    if (sessionId) {
        headers["Mcp-Session-Id"] = sessionId;
    }
    const res = await fetch(`${API}/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: requestId++, method, params }),
    });
    if (res.status !== 200) {
        throw new Error(`MCP ${method} failed HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const sid = res.headers.get("mcp-session-id");
    const body = await parseMcpResponse(res);
    return { ...body, sid };
}

async function listTools(): Promise<Array<Record<string, unknown>>> {
    const response = await mcp("tools/list", {});
    if (response.error !== undefined) {
        throw new Error(`MCP tools/list failed: ${JSON.stringify(response.error)}`);
    }
    return ((response.result as { tools?: Array<Record<string, unknown>> })?.tools ?? []);
}

async function touchToolNames(): Promise<{ read?: string; write?: string }> {
    const tools = await listTools();
    const read = tools.find(t => typeof t.name === "string" && t.name.includes("tasks_read"));
    const write = tools.find(t => typeof t.name === "string" && t.name.includes("tasks_write"));
    if (typeof read?.name === "string") {
        readToolName = read.name;
    }
    if (typeof write?.name === "string") {
        writeToolName = write.name;
    }
    return {
        ...(typeof read?.name === "string" ? { read: read.name } : {}),
        ...(typeof write?.name === "string" ? { write: write.name } : {}),
    };
}

async function waitForTools(predicate: (names: { read?: string; write?: string }) => boolean, timeoutMs = 15_000): Promise<{ read?: string; write?: string }> {
    const deadline = Date.now() + timeoutMs;
    let names = await touchToolNames();
    while (!predicate(names) && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 300));
        names = await touchToolNames();
    }
    return names;
}

async function callTool(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string; data: unknown }> {
    const response = await mcp("tools/call", { name, arguments: args });
    if (response.error !== undefined) {
        return { isError: true, text: JSON.stringify(response.error), data: null };
    }
    const result = response.result as {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
        structuredContent?: unknown;
    };
    const text = (result.content ?? [])
        .filter(item => item.type === "text" && typeof item.text === "string")
        .map(item => item.text)
        .join("\n");
    let data = result.structuredContent;
    if (data === undefined && text) {
        try {
            data = JSON.parse(text);
        } catch {
            // Keep text-only response.
        }
    }
    return { isError: Boolean(result.isError), text, data };
}

async function enableWrites(): Promise<{ read?: string; write?: string }> {
    const notebookId = await waitForOpenNotebook();
    await writeSettings({ ...baseSettingsObject(), taskNotebookId: notebookId, agentAllowWrites: true });
    const names = await waitForTools(n => Boolean(n.write));
    if (!names.write) {
        throw new Error("tasks_write did not appear after enabling agent writes");
    }
    return names;
}

async function waitForOpenNotebook(): Promise<string> {
    const body = await kernel<{ notebooks?: { id: string; name: string; closed?: boolean }[] }>("/api/notebook/lsNotebooks");
    const open = (body.notebooks ?? []).find(n => !n.closed);
    if (!open) {
        throw new Error("No open notebook in target workspace");
    }
    return open.id;
}

async function waitForSql<T>(sql: string, ok: (rows: T[]) => boolean, timeoutMs = 20_000): Promise<T[]> {
    const deadline = Date.now() + timeoutMs;
    let rows = await kernel<T[]>("/api/query/sql", { stmt: sql });
    while (!ok(rows) && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 300));
        rows = await kernel<T[]>("/api/query/sql", { stmt: sql });
    }
    return rows;
}

if (TOKEN) {
    try {
        const probe = await fetch(`${API}/api/system/version`, { headers: { Authorization: `Token ${TOKEN}` } });
        reachable = probe.ok;
    } catch {
        reachable = false;
    }
}
failIfKernelRequired(reachable, target);

if (reachable) {
    const init = await mcp("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "quipulo-integration-test", version: "0" },
    });
    if (init.error !== undefined) {
        throw new Error(`MCP initialize failed: ${JSON.stringify(init.error)}`);
    }
    sessionId = init.sid ?? "";
    initialSettings = await readSettings();
    try {
        const conf = await kernel<{ conf?: { ai?: { mcp?: { exposurePolicy?: { default?: string; overrides?: Record<string, string> } } } } }>("/api/system/getConf");
        const policy = conf.conf?.ai?.mcp?.exposurePolicy;
        if (policy) {
            initialExposure = { overrides: { ...(policy.overrides ?? {}) } };
        }
    } catch {
        initialExposure = null;
    }
    const names = await touchToolNames();
    if (names.read) {
        pluginReady = true;
    } else if (process.env.QUIPULO_TEST_REQUIRE_KERNEL === "1") {
        const late = await waitForTools(n => Boolean(n.read), 15_000);
        pluginReady = Boolean(late.read);
        if (!pluginReady) {
            throw new Error("Quipulo Agent capabilities are not registered in the target kernel; build the plugin and run `node scripts/link.mjs` before integration tests.");
        }
    } else {
        console.warn(`[agent:mcp] skipped: Quipulo Agent capabilities not found at ${describeKernelTarget(target)}; build and link the plugin first`);
    }
}

async function cleanup(): Promise<void> {
    if (!reachable) {
        return;
    }
    for (const id of created) {
        try {
            await kernel("/api/filetree/removeDocByID", { id });
        } catch {
            console.warn("[agent:mcp] cleanup failed:", id);
        }
    }
    try {
        const rows = await kernel<{ id: string }[]>("/api/query/sql", {
            stmt: `select id from blocks where type='d' and substr(content, 1, ${PREFIX.length}) = '${PREFIX}'`,
        });
        for (const row of rows) {
            try {
                await kernel("/api/filetree/removeDocByID", { id: row.id });
            } catch {
                // Best effort.
            }
        }
    } catch {
        // Best effort.
    }
    if (exposureCapabilityId) {
        try {
            const restore: Record<string, string | null> = { [exposureCapabilityId]: null };
            for (const [key, value] of Object.entries(initialExposure?.overrides ?? {})) {
                restore[key] = value;
            }
            await kernel("/api/setting/patch", { ai: { mcp: { exposurePolicy: { overrides: restore } } } });
        } catch (error) {
            console.warn("[agent:mcp] failed to restore MCP exposure policy:", error);
        }
    }
    try {
        if (initialSettings.existed && initialSettings.text !== null) {
            const fd = new FormData();
            fd.append("path", SETTINGS_PATH);
            fd.append("file", new Blob([initialSettings.text], { type: "application/json" }), "settings.json");
            const res = await fetch(`${API}/api/file/putFile`, { method: "POST", headers: { Authorization: `Token ${TOKEN}` }, body: fd });
            const json = await res.json().catch(() => null) as { code?: number; msg?: string } | null;
            if (!res.ok || json?.code !== 0) {
                console.warn("[agent:mcp] failed to restore plugin settings:", res.status, json?.msg);
            }
        } else {
            await removeSettings();
        }
    } catch (error) {
        console.warn("[agent:mcp] failed to restore plugin settings:", error);
    }
}

afterAll(async () => {
    await cleanup();
});

describe.skipIf(!reachable || !pluginReady)("Agent MCP capabilities (real kernel · real /mcp)", () => {
    it("exposes read tools by default; write tools appear only when settings allow writes", async () => {
        await removeSettings();
        const readOnly = await waitForTools(n => Boolean(n.read) && !n.write);
        expect(readOnly.read).toBeTruthy();
        expect(readOnly.write).toBeUndefined();
        expect(readToolName).toMatch(/^plugin__siyuan_plugin_quipulo__tasks_read__/);

        const result = await callTool(readToolName, { action: "list_lists" });
        expect(result.isError).toBe(false);
        expect(result.data).toMatchObject({ action: "list_lists" });
        expect(Array.isArray((result.data as { lists: unknown[] }).lists)).toBe(true);

        const bad = await callTool(readToolName, { action: "list", limit: 999 });
        expect(bad.isError).toBe(true);
        expect(bad.text).toMatch(/invalid|limit|100/i);

        const writable = await enableWrites();
        expect(writable.write).toBeTruthy();
        expect(writeToolName).toMatch(/^plugin__siyuan_plugin_quipulo__tasks_write__/);
    });

    it("creates, lists, updates, completes, and reopens tasks through tools with real attribute effects", async () => {
        const names = await enableWrites();
        expect(names.read).toBeTruthy();
        expect(names.write).toBeTruthy();
        const suffix = String(Date.now());
        const listA = `${PREFIX}list-a-${suffix}`;
        const listB = `${PREFIX}list-b-${suffix}`;
        const titleA = `${PREFIX}recurring-${suffix}`;
        const titleB = `${PREFIX}unscheduled-${suffix}`;

        const createA = await callTool(writeToolName, {
            action: "create",
            title: titleA,
            due: "2030-01-02",
            priority: "high",
            listName: listA,
            tags: ["agent", "recurring"],
            repeat: "daily",
        });
        expect(createA.isError, createA.text).toBe(false);
        const taskA = (createA.data as { task: { id: string; due: string | null; repeat: string | null; listName: string | null } }).task;
        created.push(taskA.id);
        expect(taskA).toMatchObject({ title: titleA, due: "2030-01-02", priority: "high", listName: listA, repeat: "daily", tags: ["agent", "recurring"] });
        expect(taskA.id).toMatch(/^[\w-]{4,64}$/);

        const attrsA = await kernel<Record<string, string>>("/api/attr/getBlockAttrs", { id: taskA.id });
        expect(attrsA[ATTR.task]).toBe("1");
        expect(attrsA[ATTR.due]).toBe("20300102");
        expect(attrsA[ATTR.pri]).toBe("1");
        expect(attrsA[ATTR.list]).toBe(listA);
        expect(attrsA[ATTR.repeat]).toBe("FREQ=DAILY");
        expect(attrsA.tags).toBe("agent,recurring");

        await kernel("/api/block/appendBlock", { parentID: taskA.id, dataType: "markdown", data: "Detailed agent note" });

        const createB = await callTool(writeToolName, {
            action: "create",
            title: titleB,
            priority: "low",
            listName: listA,
        });
        expect(createB.isError, createB.text).toBe(false);
        const taskB = (createB.data as { task: { id: string } }).task;
        created.push(taskB.id);

        await waitForSql<{ id: string }>(
            `select id from blocks where type='d' and substr(content, 1, ${PREFIX.length}) = '${PREFIX}'`,
            rows => rows.length >= 2,
        );
        const filtered = await waitForSql<Record<string, unknown>>(
            `select value from attributes where name='${ATTR.list}' and value='${listA}'`,
            rows => rows.length >= 2,
        );
        expect(filtered.length).toBeGreaterThanOrEqual(2);

        const listCall = await waitForList(readToolName, { action: "list", listName: listA, status: "open", priority: "high" }, (data) => {
            const tasks = (data as { tasks?: Array<{ id?: string }> } | null)?.tasks;
            return Array.isArray(tasks) && tasks.some(item => item.id === taskA.id);
        });
        const listData = listCall as { tasks: Array<Record<string, unknown>>; hasMore: boolean; nextOffset: number | null };
        expect(listData).toMatchObject({ hasMore: false, nextOffset: null });
        expect(listData.tasks.find(t => t.id === taskA.id)).toMatchObject({
            title: titleA,
            status: "open",
            due: "2030-01-02",
            priority: "high",
            listName: listA,
            repeat: "daily",
        });

        const page = await callTool(readToolName, { action: "list", listName: listA, limit: 1 });
        expect(page.isError).toBe(false);
        const pageData = page.data as { tasks: unknown[]; hasMore: boolean; nextOffset: number | null };
        expect(pageData.tasks).toHaveLength(1);
        expect(pageData.hasMore).toBe(true);
        expect(pageData.nextOffset).toBe(1);

        const unscheduled = await callTool(readToolName, { action: "list", listName: listA, unscheduled: true });
        expect(unscheduled.isError).toBe(false);
        expect((unscheduled.data as { tasks: Array<{ id: string }> }).tasks.map(t => t.id)).toEqual([taskB.id]);

        const dateRange = await callTool(readToolName, { action: "list", listName: listA, dueFrom: "2030-01-01", dueTo: "2030-01-31" });
        expect(dateRange.isError).toBe(false);
        expect((dateRange.data as { tasks: Array<{ id: string }> }).tasks.map(t => t.id)).toContain(taskA.id);
        expect((dateRange.data as { tasks: Array<{ id: string }> }).tasks.map(t => t.id)).not.toContain(taskB.id);

        const listsCall = await waitForList(readToolName, { action: "list_lists" }, (data) => {
            const lists = (data as { lists?: Array<{ name: string; openTasks: number }> })?.lists ?? [];
            return lists.some(l => l.name === listA && l.openTasks === 2);
        }) as { lists: Array<{ name: string; openTasks: number }>; inboxOpenTasks: number };
        expect(listsCall.lists.find(l => l.name === listA)?.openTasks).toBe(2);
        expect(typeof listsCall.inboxOpenTasks).toBe("number");

        const detail = await callTool(readToolName, { action: "get", id: taskA.id, includeBody: true });
        expect(detail.isError, detail.text).toBe(false);
        expect(detail.data).toMatchObject({
            action: "get",
            task: {
                id: taskA.id,
                title: titleA,
                status: "open",
                due: "2030-01-02",
                priority: "high",
                listName: listA,
                repeat: "daily",
                tags: ["agent", "recurring"],
                reminders: [],
                pinned: false,
                subtaskProgress: { done: 0, total: 0 },
            },
        });
        const body = (detail.data as { task: { body: unknown } }).task.body;
        expect(typeof body).toBe("string");
        expect(body).toContain("Detailed agent note");
        expect(body).not.toContain("title:");
        expect(body).not.toContain(`# ${titleA}`);

        await kernel("/api/attr/setBlockAttrs", { id: taskA.id, attrs: { [ATTR.remind]: "203001010900" } });
        const updateRepeat = await callTool(writeToolName, { action: "update", id: taskA.id, due: "2030-01-03", repeat: "weekly" });
        expect(updateRepeat.isError, updateRepeat.text).toBe(false);
        expect(updateRepeat.data).toMatchObject({
            task: { due: "2030-01-03", repeat: "weekly" },
        });
        const attrsRepeat = await kernel<Record<string, string>>("/api/attr/getBlockAttrs", { id: taskA.id });
        expect(attrsRepeat[ATTR.due]).toBe("20300103");
        expect(attrsRepeat[ATTR.remind]).toBe("203001020900");
        expect(attrsRepeat[ATTR.repeat]).toBe("FREQ=WEEKLY;BYDAY=TH");

        const newTitleB = `${titleB}-updated`;
        const updateB = await callTool(writeToolName, {
            action: "update",
            id: taskB.id,
            title: newTitleB,
            due: "2030-02-01T09:30",
            priority: "medium",
            listName: listB,
            tags: ["updated", "x"],
        });
        expect(updateB.isError, updateB.text).toBe(false);
        expect(updateB.data).toMatchObject({
            action: "update",
            task: {
                id: taskB.id,
                title: newTitleB,
                due: "2030-02-01T09:30",
                priority: "medium",
                listName: listB,
                tags: ["updated", "x"],
            },
        });
        const attrsB = await kernel<Record<string, string>>("/api/attr/getBlockAttrs", { id: taskB.id });
        expect(attrsB[ATTR.due]).toBe("203002010930");
        expect(attrsB[ATTR.pri]).toBe("2");
        expect(attrsB[ATTR.list]).toBe(listB);
        expect(attrsB.tags).toBe("updated,x");

        await kernel("/api/attr/setBlockAttrs", { id: taskB.id, attrs: { [ATTR.remind]: "203001310900" } });
        const clearB = await callTool(writeToolName, {
            action: "update",
            id: taskB.id,
            due: null,
            priority: "none",
            listName: null,
            tags: [],
        });
        expect(clearB.isError, clearB.text).toBe(false);
        expect(clearB.data).toMatchObject({
            task: { due: null, priority: "none", listName: null, tags: [] },
        });
        const clearedB = await kernel<Record<string, string>>("/api/attr/getBlockAttrs", { id: taskB.id });
        expect(clearedB[ATTR.due] ?? "").toBe("");
        expect(clearedB[ATTR.pri] ?? "").toBe("");
        expect(clearedB[ATTR.list] ?? "").toBe("");
        expect(clearedB[ATTR.remind] ?? "").toBe("");
        expect(clearedB.tags ?? "").toBe("");

        const complete = await callTool(writeToolName, { action: "complete", id: taskA.id });
        expect(complete.isError, complete.text).toBe(false);
        const completeData = complete.data as { taskId: string; status: string; changed: boolean; nextTaskId: string | null };
        expect(completeData).toMatchObject({ taskId: taskA.id, status: "done", changed: true });
        expect(completeData.nextTaskId).toBeTruthy();
        created.push(completeData.nextTaskId!);
        const doneAttrs = await kernel<Record<string, string>>("/api/attr/getBlockAttrs", { id: taskA.id });
        expect(doneAttrs[ATTR.done]).toBeTruthy();
        const nextAttrs = await kernel<Record<string, string>>("/api/attr/getBlockAttrs", { id: completeData.nextTaskId! });
        const nextInfo = await kernel<{ rootTitle?: string }>("/api/block/getBlockInfo", { id: completeData.nextTaskId! });
        expect(nextInfo.rootTitle).toBe(titleA);
        expect(nextAttrs[ATTR.task]).toBe("1");
        expect(nextAttrs[ATTR.due]).toBe("20300110");
        expect(nextAttrs[ATTR.remind]).toBe("203001090900");
        expect(nextAttrs[ATTR.repeat]).toBe(attrsRepeat[ATTR.repeat]);
        expect(nextAttrs[ATTR.list]).toBe(listA);

        const completeAgain = await callTool(writeToolName, { action: "complete", id: taskA.id });
        expect(completeAgain.isError).toBe(false);
        expect(completeAgain.data).toEqual({
            action: "complete", taskId: taskA.id, status: "done", changed: false, nextTaskId: null,
        });

        const reopen = await callTool(writeToolName, { action: "reopen", id: taskB.id });
        // taskB was never completed; reopen is a no-op now that it is open
        expect(reopen.isError).toBe(false);
        expect(reopen.data).toEqual({ action: "reopen", taskId: taskB.id, status: "open", changed: false });
        const completeB = await callTool(writeToolName, { action: "complete", id: taskB.id });
        expect(completeB.isError).toBe(false);
        expect(completeB.data).toMatchObject({ taskId: taskB.id, status: "done", changed: true, nextTaskId: null });
        const reopenB = await callTool(writeToolName, { action: "reopen", id: taskB.id });
        expect(reopenB.data).toEqual({ action: "reopen", taskId: taskB.id, status: "open", changed: true });
        const reopenAgain = await callTool(writeToolName, { action: "reopen", id: taskB.id });
        expect(reopenAgain.data).toEqual({ action: "reopen", taskId: taskB.id, status: "open", changed: false });

        const missing = await callTool(writeToolName, { action: "update", id: "20260101000000-abcdefg", title: "x" });
        expect(missing.isError).toBe(true);
        expect(missing.text).toContain("task_not_found");
        const deleteAttempt = await callTool(writeToolName, { action: "delete", id: taskA.id });
        expect(deleteAttempt.isError).toBe(true);
    });

    it("removes the write tool again when writes are disabled or the settings file is removed", async () => {
        await enableWrites();
        const oldWriteName = writeToolName;
        expect(oldWriteName).toBeTruthy();
        const notebookId = await waitForOpenNotebook();
        await writeSettings({ ...baseSettingsObject(), taskNotebookId: notebookId, agentAllowWrites: false });
        const disabled = await waitForTools(n => Boolean(n.read) && !n.write);
        expect(disabled.write).toBeUndefined();
        const attempt = await callTool(oldWriteName, { action: "create", title: "Should not run" });
        expect(attempt.isError).toBe(true);

        await removeSettings();
        const removed = await waitForTools(n => Boolean(n.read) && !n.write);
        expect(removed.write).toBeUndefined();
    });
});

describe.skipIf(!reachable || !pluginReady)("Agent MCP exposure policy (real kernel · real /mcp)", () => {
    it("honors SiYuan's per-capability MCP exposure policy at tools/list and tools/call", async () => {
        const capabilities = await kernel<Array<{ id: string; name: string; ownerId?: string }>>("/api/ai/lsCapabilities", {});
        const capability = capabilities.find(c => c.ownerId === "siyuan-plugin-quipulo" && c.name.includes("tasks_read"));
        expect(capability).toBeTruthy();
        exposureCapabilityId = capability!.id;
        const names = await waitForTools(n => Boolean(n.read));
        const originalReadName = names.read!;
        expect(originalReadName).toBeTruthy();

        await kernel("/api/setting/patch", { ai: { mcp: { exposurePolicy: { overrides: { [capability!.id]: "deny" } } } } });
        const denied = await waitForTools(n => !n.read);
        expect(denied.read).toBeUndefined();

        const blocked = await callTool(originalReadName, { action: "list_lists" });
        expect(blocked.isError).toBe(true);

        await kernel("/api/setting/patch", { ai: { mcp: { exposurePolicy: { overrides: { [capability!.id]: null } } } } });
        const restored = await waitForTools(n => Boolean(n.read));
        expect(restored.read).toBe(originalReadName);
        const allowed = await callTool(originalReadName, { action: "list_lists" });
        expect(allowed.isError).toBe(false);
    });
});

async function waitForList(name: string, args: Record<string, unknown>, predicate: (data: unknown) => boolean, timeoutMs = 20_000): Promise<unknown> {
    const deadline = Date.now() + timeoutMs;
    let last: { isError: boolean; text: string; data: unknown } | null = null;
    while (Date.now() < deadline) {
        const response = await callTool(name, args);
        last = response;
        if (!response.isError && predicate(response.data)) {
            return response.data;
        }
        await new Promise(r => setTimeout(r, 400));
    }
    throw new Error(`Timed out waiting for ${JSON.stringify(args)}: ${last?.text ?? "no response"}`);
}
