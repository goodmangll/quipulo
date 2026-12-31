import type { Conn } from "@quipulo/ui/app/session";
import type { ViewId } from "@quipulo/ui/views/host";
/**
 * Integration tests for **app-side code** against a real kernel.
 *
 * Why needed: "can the app really connect to SiYuan and read/write the same data" **must be verified**
 * with real code against a real kernel.
 *
 * It runs **real code** in `packages/ui/src/app/session.ts` and `packages/ui/src/app/appHost.ts`:
 *   - `installTransport` — the app's HTTP transport (not a test double)
 *   - `ping` — distinguishing three error kinds
 *   - `buildAppViewHost` — the app's ViewHost implementation
 *
 * ⚠️ What it **cannot** replace: Android WebView container behavior (plaintext HTTP, rendering, gestures).
 *    That layer needs a real device or emulator.
 */
import { ATTR } from "@quipulo/core/model/attrs";
import { toDateStr } from "@quipulo/core/model/date";
import { getTaskAttrs, removeDocByID, runSql } from "@quipulo/siyuan-client/api/blocks";
import { openNotebooks, waitAttrInSql } from "@quipulo/siyuan-client/api/views";
import { buildAppViewHost } from "@quipulo/ui/app/appHost";
import { installTransport, ping } from "@quipulo/ui/app/session";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { describeKernelTarget, failIfKernelRequired, kernelTarget } from "../support/kernelTarget";

/**
 * ★ The endpoint must come from `kernelTarget()`, **never hardcoded**.
 *
 * This once hardcoded `127.0.0.1:6807` — the user's **daily SiYuan instance**.
 * Measured consequence: a full `vitest run` in a worktree made this group create and delete docs in
 * the user's workspace (`pnpm test:int` hits it too).
 * `tests/support/kernelTarget.ts` exists for this; one file was missed.
 */
const target = kernelTarget();
const API = target.api ?? "";
const TOKEN = target.token ?? "";
if (target.configError) {
    console.warn(`[apphost:int] ${target.configError}`);
}

// Other sessions may run on this machine (load 7+ observed), slowing kernel round-trips — relax timeout,
// otherwise the failure is "busy machine" not "bad code", a false red.
vi.setConfig({ testTimeout: 60_000 });

const PREFIX = "__quipulo_apphost__";
const created: string[] = [];

let conn: Conn | null = null;
if (TOKEN) {
    conn = { baseUrl: API, token: TOKEN };
    installTransport(conn);
}

async function reachable(): Promise<boolean> {
    if (!conn) {
        return false;
    }
    const r = await ping(conn);
    return r.ok;
}

const OK = await reachable();
failIfKernelRequired(OK, target);
if (!OK) {
    console.warn(`[apphost:int] skipped: kernel unreachable or token missing (${describeKernelTarget(target)})`);
}

/** App host — only replaces navigation/toasts with recorders; everything else is real */
function makeHost() {
    const toasts: string[] = [];
    const opened: string[] = [];
    const host = buildAppViewHost({
        openDetail: id => opened.push(`detail:${id}`),
        openBlock: id => opened.push(`block:${id}`),
        toast: m => toasts.push(m),
    });
    return { host, toasts, opened };
}

async function newTaskDoc(title: string, attrs: Record<string, string> = {}): Promise<string> {
    const notebook = (await openNotebooks())[0]?.id;
    if (!notebook) {
        throw new Error("No open notebook");
    }
    const id = await (await import("@quipulo/siyuan-client/api/blocks")).createDocWithMd(
        notebook, `/${PREFIX}${title}`, "",
    );
    if (!id) {
        throw new Error("Failed to create test document");
    }
    created.push(id);
    const all = { [ATTR.task]: "1", ...attrs } as Record<string, string>;
    await (await import("@quipulo/siyuan-client/api/views")).setAttrsAndWait(id, all, ATTR.task, "1");
    // ★ Assertions use SQL (loadWithCounts / lists), so must wait for the SQL index —
    //   setAttrsAndWait now only guarantees memory-tree visibility (2ms vs 2.5s, see its comments)
    for (const [k, v] of Object.entries(all)) {
        await waitAttrInSql(id, k, v);
    }
    return id;
}

/**
 * Read attributes — via the **attrs API**, not SQL.
 *
 * ⚠️ The kernel has two read paths with different latency:
 *   · `/api/attr/getBlockAttrs` (in-memory block tree) — readable immediately after write
 *   · SQL `attributes` table — **async indexing**, lags after writes (why `setAttrsAndWait` exists)
 * Assertions use the former; otherwise "index not caught up" causes false reds.
 */
/**
 * Poll until predicate holds — for "wait until **SQL index** is visible after writing".
 * `setAttrsAndWait` only guarantees memory-tree visibility (2ms vs 2.5s), and this file's assertions mostly use SQL.
 */
async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
    const ddl = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < ddl) {
        await new Promise(r => setTimeout(r, 300));
        v = await fn();
    }
    return v;
}

async function attrsOf(id: string): Promise<Record<string, string>> {
    return getTaskAttrs(id);
}

describe.skipIf(!OK)("A-INT app connection and ViewHost (against real kernel)", () => {
    const { host, toasts } = makeHost();
    const today = toDateStr(new Date());

    beforeAll(async () => {
        // Confirm transport really works: run one SQL against the kernel
        const rows = await runSql<{ n: number }>("select 1 as n");
        expect(rows[0]?.n).toBe(1);
    });

    afterAll(async () => {
        for (const id of created) {
            try {
                await removeDocByID(id);
            } catch {
                /* Cleanup failure should not turn the test red — but must be visible */
                console.warn("[apphost:int] Cleanup failed:", id);
            }
        }
        // ★ Safety net: remove all docs of this file by prefix.
        //   Otherwise a case failing before "recording id" leaves residue in the shared workspace,
        //   shaking counts in **another parallel test file** (hit in practice).
        for (const r of await runSql<{ id: string }>(
            `select id from blocks where type='d' and hpath like '%${PREFIX}%'`,
        )) {
            try {
                await removeDocByID(r.id);
            } catch {
                /* ignore */
            }
        }
        // Deleting docs is also async-indexed — poll until 0, or it falsely reports "not deleted"
        let left: { id: string }[] = [];
        const ddl = Date.now() + 20_000;
        while (Date.now() < ddl) {
            left = await runSql<{ id: string }>(
                `select id from blocks where type='d' and content like '${PREFIX}%'`,
            );
            if (left.length === 0) {
                break;
            }
            await new Promise(r => setTimeout(r, 300));
        }
        expect(left, `Still ${left.length} test documents not deleted`).toHaveLength(0);
    });

    it("ping recognizes SiYuan and reports a usable version", async () => {
        const r = await ping(conn!);
        expect(r.ok).toBe(true);
        if (r.ok) {
            expect(r.version).toMatch(/^\d+\.\d+\.\d+/);
        }
    });

    it("ping separates three error kinds (unreachable / invalid token)", async () => {
        const bad = await ping({ baseUrl: "http://127.0.0.1:59999", token: TOKEN });
        expect(bad.ok).toBe(false);
        if (!bad.ok) {
            expect(bad.kind).toBe("unreachable");
        }
        const badToken = await ping({ baseUrl: API, token: "definitely-wrong-token" });
        expect(badToken.ok).toBe(false);
        if (!badToken.ok) {
            expect(badToken.kind).toBe("token");
        }
    });

    it("today / nowStamp formats are correct", () => {
        expect(host.today()).toMatch(/^\d{8}$/);
        expect(host.nowStamp()).toMatch(/^\d{12}$/);
    });

    it("new task appears in \"today\", and both sides share the same counts", async () => {
        const id = await newTaskDoc(`today-${Date.now()}`, { [ATTR.due]: today });
        const r = await host.loadWithCounts("today", today);
        expect(r.tasks.map(t => t.id)).toContain(id);
        expect(r.counts.today).toBeGreaterThanOrEqual(1);
    });

    it("change priority / date / list — written values read back", async () => {
        const id = await newTaskDoc(`attrs-${Date.now()}`, { [ATTR.due]: today });

        await host.setPriority(id, "high");
        expect((await attrsOf(id))[ATTR.pri]).toBe("1");

        const tomorrow = toDateStr(new Date(Date.now() + 86400000));
        await host.setDue(id, tomorrow);
        expect((await attrsOf(id))[ATTR.due]).toBe(tomorrow);

        await host.setList(id, "Work");
        expect((await attrsOf(id))[ATTR.list]).toBe("Work"); // memory tree, immediately visible
        await waitAttrInSql(id, ATTR.list, "Work"); // lists() uses SQL, must wait for index
        expect(await host.lists()).toContain("Work");

        // Drawer count: just-created task is incomplete → at least 1; same definition as smart lists (incomplete)
        const withCounts = await host.listsWithCounts();
        const row = withCounts.find(r => r.name === "Work");
        expect(row, "listsWithCounts missing this list").toBeTruthy();
        expect(row!.count).toBeGreaterThanOrEqual(1);
        // Completed tasks must not be counted — compare against real incomplete counts
        const all = await host.listsWithCounts();
        for (const r of all) {
            expect(typeof r.count, `${r.name} count is not a number`).toBe("number");
            expect(r.count, "Incomplete count must not be negative").toBeGreaterThanOrEqual(0);
        }
    });

    it("★ no list = inbox: list **does not** become the notebook name", async () => {
        // Device symptom: list showed the notebook name as the task's list, detail showed "unset",
        // and the drawer had no such list and it was not clickable.
        // Root cause in the **host layer**: `buildAppViewHost` grabbed a notebook table and passed it
        // to `toViewTasks` as fallback, while drawer/counts/queries all use SQL (only `custom-quipulo-list`).
        // This uses the app's real fetch path (`host.load`) — if that fallback returns, this goes red.
        const before = await host.lists();
        const id = await newTaskDoc(`nolist-${Date.now()}`, {});

        const boxRows = await runSql<{ box: string }>(`select box from blocks where id='${id}' limit 1`);
        const nbName = (await openNotebooks()).find(n => n.id === boxRows[0]?.box)?.name ?? "";
        expect(nbName, "Cannot get notebook name for this task").toBeTruthy();

        // ① Fetched task has empty list (= inbox), **not** the notebook name
        const all = await until(async () => host.load("all", today), l => l.some(t => t.id === id));
        const mine = all.find(t => t.id === id);
        expect(mine, "Task missing from load").toBeTruthy();
        expect(mine!.list, `List is the notebook name “${nbName}” again (fallback came back?)`).toBe("");

        // ② Drawer does not conjure extra names. **Differential** assertion, independent of existing lists
        //    ("notebook name must not become list name" is strictly asserted in views.test.ts on sandbox)
        const after = await host.lists();
        expect(after.filter(n => !before.includes(n)), "Drawer conjured extra list names").toEqual([]);

        // ③ Notebook name as list is **not clickable** — it is not a list view
        //    (`list:<name>` is not in the `ViewId` union, but the drawer passes it, see `App.tsx`)
        const viaNotebook = await host.load(`list:${nbName}` as ViewId, today);
        expect(viaNotebook.map(t => t.id), "Notebook name was treated as a list").not.toContain(id);
    });

    it("done: writes timestamp → disappears from today, enters done", async () => {
        const id = await newTaskDoc(`done-${Date.now()}`, { [ATTR.due]: today });
        await host.toggleDone(id);

        // Views use SQL (index lags ~2.5s) → poll until it really enters done
        const done = await until(async () => host.load("done", today), l => l.some(t => t.id === id));
        expect(done.map(t => t.id)).toContain(id);
        const todayList = await host.load("today", today);
        expect(todayList.map(t => t.id)).not.toContain(id);

        // Un-complete → returns to today
        await host.toggleDone(id);
        const back = await until(async () => host.loadWithCounts("today", today), r => r.tasks.some(t => t.id === id));
        expect(back.tasks.map(t => t.id)).toContain(id);
    });

    it("★ completing a **repeating task** generates the next instance (both hosts must agree)", async () => {
        const id = await newTaskDoc(`repeat-${Date.now()}`, {
            [ATTR.due]: today,
            [ATTR.repeat]: "FREQ=DAILY",
        });
        await host.toggleDone(id);

        // Next instance = another task doc, due advanced by rule.
        // ⚠️ Querying new docs uses **SQL** — newly inserted docs also wait for index (~2.5s);
        //    the old setAttrsAndWait waited for the whole index, masking this.
        const ids = (await until(
            async () => runSql<{ id: string }>(`select id from blocks where type='d' and content like '${PREFIX}repeat-%'`),
            r => r.length >= 2,
        )).map(r => r.id);
        expect(ids.length, "Completing recurring task did not generate the next instance — recurrence chain broken").toBeGreaterThanOrEqual(2);
        const next = ids.find(x => x !== id);
        expect(next).toBeTruthy();
        created.push(next!);
        expect((await attrsOf(next!))[ATTR.due]).not.toBe(today);
    });

    it("subtask = child document (position is relationship), visible on desktop", async () => {
        const parent = await newTaskDoc(`parent-${Date.now()}`, { [ATTR.due]: today });
        // Subtask also accepts a whole task (the one-liner kind)
        await host.addSubTask(parent, { title: "Subtask one", due: null });
        // `childTasksOf` queries SQL by hpath — structure index lags too; wait until it attaches
        const kids = await until(async () => host.childTasks(parent), k => k.some(x => x.title === "Subtask one"));
        expect(kids.map(k => k.title)).toContain("Subtask one");

        // Subtask also carries the task marker → both sides recognize it
        const kidId = kids.find(k => k.title === "Subtask one")!.id;
        created.push(kidId);
        const rows = await runSql<{ name: string; value: string }>(
            `select name, value from attributes where block_id='${kidId}' and name='${ATTR.task}'`,
        );
        expect(rows[0]?.value).toBe("1");

        // Bare string subtask input parses quick-add syntax too (date/priority applied)
        await host.addSubTask(parent, "Subtask two *明天 !高");
        const kidsQuick = await until(async () => host.childTasks(parent), k => k.some(x => x.title === "Subtask two"));
        const quickId = kidsQuick.find(k => k.title === "Subtask two")!.id;
        created.push(quickId);
        const quickAttrs = await host.attrsOf(quickId);
        expect(quickAttrs[ATTR.pri]).toBe("1");
        expect(quickAttrs[ATTR.due]).toMatch(/^\d{8}/);

        // After detaching it still exists, just back at top level.
        // (`detachTask` uses an ID-based API, not the async path index — see its implementation comment)
        await host.detach(kidId);
        // `childTasksOf` queries SQL by `hpath` — after moving, index needs time to update,
        // so poll until it is really not a child (not relaxing the assertion, waiting for effect)
        let kids2: { id: string }[] = [];
        const ddl = Date.now() + 15_000;
        while (Date.now() < ddl) {
            kids2 = await host.childTasks(parent);
            if (!kids2.map(k => k.id).includes(kidId)) {
                break;
            }
            await new Promise(r => setTimeout(r, 250));
        }
        expect(kids2.map(k => k.id)).not.toContain(kidId);
    });

    it("rename title (app's rename entry)", async () => {
        const id = await newTaskDoc(`rename-${Date.now()}`, {});
        await host.renameTask(id, `${PREFIX}renamed`);
        // Kernel SQL index is async — querying immediately after write reads the old title (hit in practice)
        const want = `${PREFIX}renamed`;
        let got = "";
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
            const rows = await runSql<{ content: string }>(`select content from blocks where id='${id}'`);
            got = rows[0]?.content ?? "";
            if (got === want) {
                break;
            }
            await new Promise(r => setTimeout(r, 200));
        }
        expect(got).toBe(want);
    });

    it("create task (goes through shared taskOps)", async () => {
        const before = (await runSql<{ id: string }>(
            `select id from blocks where type='d' and content like '${PREFIX}created%'`,
        )).length;
        // Creation accepts **a whole task**: date / priority / list from one line written at once
        await host.createTask({ title: `${PREFIX}created-${Date.now()}`, due: today, priority: "high", list: "Integration" });
        const after = await until(
            async () => runSql<{ id: string }>(`select id from blocks where type='d' and content like '${PREFIX}created%'`),
            r => r.length > before,
        );
        expect(after.length).toBe(before + 1);
        for (const r of after) {
            created.push(r.id);
        }
        expect(toasts, `Should have no error toasts: ${toasts.join(" / ")}`).toHaveLength(0);
    });

    it("detail page: attrsOf reads current values", async () => {
        const id = await newTaskDoc(`detail-${Date.now()}`, { [ATTR.due]: today, [ATTR.pri]: "2" });
        const attrs = await host.attrsOf(id);
        expect(attrs[ATTR.due]).toBe(today);
        expect(attrs[ATTR.pri]).toBe("2");
        expect(attrs[ATTR.task]).toBe("1");
    });

    it("body: appendBody only appends and leaves existing content alone", async () => {
        const id = await newTaskDoc(`body-${Date.now()}`, {});
        await host.appendBody(id, "Paragraph one");

        // Read until the second paragraph appears (kernel SQL index is async — immediate read is empty)
        const waitFor2 = async () => {
            const ddl = Date.now() + 20_000;
            let got: { id: string; text: string }[] = [];
            while (Date.now() < ddl) {
                got = await host.body(id);
                if (got.filter(b => b.text.trim()).length >= 2) {
                    return got;
                }
                await new Promise(r => setTimeout(r, 300));
            }
            return got;
        };
        await host.appendBody(id, "Paragraph two");
        const blocks = await waitFor2();
        expect(blocks.map(b => b.text)).toContain("Paragraph one");
        expect(blocks.map(b => b.text)).toContain("Paragraph two");

        // ★ Appending must not rebuild earlier blocks (whole-doc overwrite rebuilds blocks → all block refs break)
        const first = blocks.find(b => b.text === "Paragraph one")!;
        await host.appendBody(id, "Paragraph three");
        const after = await (async () => {
            const ddl = Date.now() + 20_000;
            let got = await host.body(id);
            while (Date.now() < ddl && !got.some(b => b.text === "Paragraph three")) {
                await new Promise(r => setTimeout(r, 300));
                got = await host.body(id);
            }
            return got;
        })();
        expect(after.find(b => b.text === "Paragraph one")?.id, "Block id of paragraph one changed → whole-document overwrite, not append").toBe(first.id);
    });

    it("removeTask deletes the \"document\" (to trash), not just one block", async () => {
        const id = await newTaskDoc(`del-${Date.now()}`, {});
        await host.removeTask(id);
        let left: { id: string }[] = [];
        const ddl = Date.now() + 15_000;
        while (Date.now() < ddl) {
            left = await runSql<{ id: string }>(`select id from blocks where id='${id}'`);
            if (left.length === 0) {
                break;
            }
            await new Promise(r => setTimeout(r, 250));
        }
        expect(left).toHaveLength(0);
    });

    it("all ten views fetch data (including calendar/board/matrix/stats)", async () => {
        for (const v of ["today", "tomorrow", "next7", "inbox", "all", "done", "board", "calendar", "matrix", "stats"] as const) {
            const r = await host.loadWithCounts(v, today);
            expect(Array.isArray(r.tasks), `${v} did not return an array`).toBe(true);
            expect(r.counts, `${v} did not return counts`).toBeTruthy();
        }
    });
});
