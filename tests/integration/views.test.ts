import type { TaskRow } from "@quipulo/ui/views/model";
import { ATTR } from "@quipulo/core/model/attrs";
import {
    createDocWithMd, removeDocByID, runSql, setBlockAttrs, setTransport,
} from "@quipulo/siyuan-client/api/blocks";
import { childTaskProgress, childTasksOf, waitAttrInSql } from "@quipulo/siyuan-client/api/views";
import { VIEW_TABS } from "@quipulo/ui/views/host";
import { listColumns, toViewTasks } from "@quipulo/ui/views/model";
import { calendarSql, countsFromRow, countSql, countsSql, listSql, listsSql, listsWithCountsSql, listWithCountsSql, smartListIds, sqlForView } from "@quipulo/ui/views/query";
/**
 * Integration tests for view-layer SQL: **every SQL statement is really executed by the kernel**.
 *
 * Why needed: unit tests can only assert "does the SQL string contain this", while SQL is
 * **actually executed** — once 17 unit tests were all green, yet opening the Tab on device failed
 * with `no such column: b.due`.
 *
 * ★ Model: **task = document**. Tests therefore create documents, not - [ ] blocks.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeKernelTarget, failIfKernelRequired, kernelTarget } from "../support/kernelTarget";

const target = kernelTarget();
const API = target.api ?? "";
const TOKEN = target.token ?? "";
let NB = "";
/** Sandbox notebook name — "it must not become a list name" is targeted by an assertion here */
let NB_NAME = "";
const PREFIX = "__quipulo_viewdoc__";

let reachable = false;
if (TOKEN) {
    try {
        const res = await fetch(`${API}/api/query/sql`, {
            method: "POST",
            headers: { "Authorization": `Token ${TOKEN}`, "Content-Type": "application/json" },
            body: JSON.stringify({ stmt: "select 1" }),
        });
        if (!res.ok) {
            reachable = false;
        } else {
            NB = await pickNotebook();
            reachable = !!NB;
        }
    } catch {
        reachable = false;
    }
}
failIfKernelRequired(reachable, target);
if (!reachable) {
    console.warn(`[views:int] skipped: kernel unreachable (${describeKernelTarget(target)}), or no open notebook in workspace`);
} else {
    console.log(`[views:int] Kernel reachable: ${describeKernelTarget(target)}, using notebook ${NB}`);
}

setTransport(async (url, data) => {
    const res = await fetch(API + url, {
        method: "POST",
        headers: { "Authorization": `Token ${TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(data ?? {}),
    });
    return (await res.json()) as { code: number; msg?: string; data: unknown };
});

/**
 * Pick an available notebook.
 *
 * ⚠️ **Never hardcode a notebook id**: that leaks the developer's workspace info into the public
 *    repo and makes it un-runnable after cloning (no same id exists there).
 * Skip the whole group with a reason when no notebook is available (no silent skips).
 */
/**
 * Write attributes and return only **after the SQL index sees them**.
 *
 * ⚠️ Everything asserted here uses SQL (`listSql` / `countsSql` …), so wait yourself:
 * `setAttrsAndWait` now waits only for "memory block tree visible" (2ms), while SQL index takes **2.5s**.
 * The UI should not wait for this slow index (`taskStore` optimistic overlay), but **tests should** — they test SQL.
 */
async function setAndWaitSql(id: string, patch: Record<string, string>): Promise<void> {
    await setBlockAttrs(id, patch);
    for (const [k, v] of Object.entries(patch)) {
        const ok = await waitAttrInSql(id, k, v === "" ? "" : v);
        if (!ok) {
            throw new Error(`SQL index did not show ${k}=${v} within 10s (id=${id})`);
        }
    }
}

async function pickNotebook(): Promise<string> {
    const res = await fetch(`${API}/api/notebook/lsNotebooks`, {
        method: "POST",
        headers: { "Authorization": `Token ${TOKEN}`, "Content-Type": "application/json" },
        body: "{}",
    });
    const body = (await res.json()) as { data?: { notebooks?: { id: string; name: string; closed?: boolean }[] } };
    const nb = (body.data?.notebooks ?? []).find(n => !n.closed);
    NB_NAME = nb?.name ?? "";
    return nb?.id ?? "";
}

const TODAY = new Date().toISOString().slice(0, 10).replace(/-/g, "");
const docs: string[] = [];
let taskDoc = "";

async function mkDoc(name: string, body: string): Promise<string> {
    const id = await createDocWithMd(NB, `/${PREFIX}-${name}`, body);
    expect(id, `Failed to create document ${name}`).toBeTruthy();
    docs.push(id!);
    return id!;
}

beforeAll(async () => {
    if (!reachable) return;
    const a = await mkDoc("Alpha", "# View task Alpha\n\nBody.\n");
    const b = await mkDoc("Beta", "# View task Beta\n\n- [ ] Subtask one\n");
    await mkDoc("Gamma", "# View task Gamma (not a task)\n");
    taskDoc = a;
    // Only A and B are marked as tasks; C stays a plain document
    for (const id of [a, b]) {
        await setAndWaitSql(id, { [ATTR.task]: "1" });
    }
    await waitForIndex(2);
});

async function waitForIndex(want: number): Promise<void> {
    for (let i = 0; i < 40; i++) {
        const rows = await runSql<{ c: number }>(
            `select count(*) c from attributes where name='${ATTR.task}' and value='1' and block_id in (select id from blocks where hpath like '/${PREFIX}-%')`,
        );
        if ((rows[0]?.c ?? 0) >= want) return;
        await new Promise(r => setTimeout(r, 250));
    }
    throw new Error("Timed out waiting for index");
}

afterAll(async () => {
    for (const id of docs) {
        await removeDocByID(id).catch(() => undefined);
    }
});

/**
 * ⚠️ These cases use 20s timeouts, not inflated arbitrarily:
 * `setAttrsAndWait` only waits for SQL visibility before returning, and SiYuan attribute writes
 * have **~2.5s** SQL visibility lag (measured 2495–2687ms). Writing attributes twice in one case
 * means two rounds; the default 5s always times out — that caused those 3 reds, easily misread as
 * "the feature is broken".
 */
describe.skipIf(!reachable)("V-INT document model: every view SQL executes on the kernel", () => {
    it("list and count SQL for all 5 smart lists execute", async () => {
        for (const id of smartListIds()) {
            const rows = await runSql<TaskRow>(listSql(id, { today: TODAY }));
            expect(Array.isArray(rows)).toBe(true);
            const c = await runSql<{ c: number }>(countSql(id, { today: TODAY }));
            expect(typeof c[0]?.c).toBe("number");
        }
    });

    it("countsSql: one SQL gets 6 numbers, and **really executes**", async () => {
        // ★ Added later: `as all` is a SQL reserved word; string assertions were green,
        //   but opening on device gave `near "all": syntax error`. SQL must really run.
        const rows = await runSql<Record<string, number>>(countsSql({ today: TODAY }));
        expect(rows).toHaveLength(1);
        for (const id of smartListIds()) {
            expect(typeof rows[0][id]).toBe("number");
        }
    });

    it("listWithCountsSql: list and counts in one SQL, **really executes**, numbers present even for empty list", async () => {
        // "Empty list but still need numbers" is why `left join ... on 1=1` exists —
        // otherwise an empty list returns zero rows and loses the counts
        for (const v of ["all", "today", "done", "board"]) {
            const rows = await runSql<TaskRow & Record<string, unknown>>(
                listWithCountsSql(v, TODAY),
            );
            expect(rows.length, v).toBeGreaterThanOrEqual(1);
            const c = countsFromRow(rows[0]);
            for (const id of smartListIds()) {
                expect(typeof c[id], `${v}.${id}`).toBe("number");
            }
            // Rows with id are task rows (not the cnt_* holder); id is empty for an empty list
            const real = rows.filter(r => r.id);
            expect(real.length).toBe(rows.length - (rows[0].id ? 0 : 1));
        }
    });

    it("★★ listWithCountsSql really runs for **every view id** in VIEW_TABS — device \"unknown smart list\" root cause", async () => {
        // Unit tests only prove "the function does not throw", while TabApp uses listWithCountsSql;
        // run it against the **real kernel**: one missing view-id → SQL dispatch, this goes red.
        for (const t of VIEW_TABS) {
            const rows = await runSql<TaskRow & Record<string, unknown>>(
                listWithCountsSql(t.id, TODAY),
            );
            expect(rows.length, t.id).toBeGreaterThanOrEqual(1);
            const c = countsFromRow(rows[0]);
            for (const id of smartListIds()) {
                expect(typeof c[id], `${t.id}.${id}`).toBe("number");
            }
        }
    });

    it("★ list view list:<name> really runs and returns only that list's tasks — device unknown-smart-list root cause", async () => {
        // Device: clicking a drawer list = fetch failure / unknown smart list: list:personal.
        // Root cause: a list is not a smart list, yet must route through sqlForView / listWithCountsSql;
        // assertId used to reject it as an invalid id.
        // Unit tests only prove "function does not throw"; run list views against the **real kernel**.
        const listName = `Test list ${Date.now() % 100000}`;
        await setAndWaitSql(taskDoc, { [ATTR.list]: listName });

        const rows = await runSql<TaskRow & Record<string, unknown>>(
            listWithCountsSql(`list:${listName}`, TODAY),
        );
        const ids = rows.filter(r => r.id).map(r => r.id);
        expect(ids, `list:${listName} did not return tasks with this list`).toContain(taskDoc);
        expect(ids.length, "Exactly one task should have this list").toBe(1);

        // When no task has that list, left join yields one row with "counts only, no id" — not a task
        const empty = await runSql<TaskRow & Record<string, unknown>>(
            listWithCountsSql(`list:NoSuchList${Date.now() % 100000}`, TODAY),
        );
        expect(empty.filter(r => r.id).length).toBe(0);
        expect(typeof countsFromRow(empty[0] ?? {}).today).toBe("number");

        // Single quotes in list names must not break SQL (escaping)
        const quoted = `O'Brien${Date.now() % 1000}`;
        await setAndWaitSql(taskDoc, { [ATTR.list]: quoted });
        const rows2 = await runSql<TaskRow & Record<string, unknown>>(
            listWithCountsSql(`list:${quoted}`, TODAY),
        );
        expect(rows2.filter(r => r.id).map(r => r.id), `List name with a single quote cannot be fetched back`).toContain(taskDoc);

        // Cleanup: clear the list attribute so other cases in this file are unaffected
        await setAndWaitSql(taskDoc, { [ATTR.list]: "" });
    }, 30000);

    it("★ no list = inbox: **notebook name never becomes list name** (pinned on real kernel)", async () => {
        // Device symptom: list showed the notebook name, detail said "unset", drawer had no such list.
        // Root cause: lists had **two read paths** — SQL (drawer/counts/list fetch/stats) only knows
        // custom-quipulo-list, while the JS mapping had an extra `attr || notebook name` fallback,
        // only in one place. That fallback is now deleted (also removed notebook identity from view model),
        // and this case pins it on the real kernel.
        expect(NB_NAME, "Cannot get sandbox notebook name").toBeTruthy();

        // A currently has no custom-quipulo-list (cleared at end of previous case)
        const rows = await runSql<TaskRow>(sqlForView("all", TODAY));
        const tasks = toViewTasks(rows, TODAY);
        const mine = tasks.find(t => t.id === taskDoc);
        expect(mine, "Alpha missing from fetched data").toBeTruthy();
        expect(mine!.list, "List is the notebook name again (fallback came back?)").toBe("");

        // ② Notebook name is not a clickable list
        const viaNotebook = await runSql<TaskRow>(sqlForView(`list:${NB_NAME}`, TODAY));
        expect(viaNotebook.map(r => r.id), "Notebook name was treated as a list").not.toContain(taskDoc);

        // ③ Drawer does not conjure the notebook name
        //    ⚠️ If someone **explicitly** names a list the same as the notebook, this goes red —
        //       that is data collision, not what this case proves; the error message says so.
        const names = (await runSql<{ name: string }>(listsSql())).map(r => r.name);
        expect(names, `Drawer conjured notebook name “${NB_NAME}”`).not.toContain(NB_NAME);

        // ④ Board really catches it in the "inbox" column
        const inbox = listColumns(tasks, []).find(c => c.key === "");
        expect(inbox?.title).toBe("收件箱");
        expect(inbox?.tasks.map(t => t.id), "Alpha did not land in the Inbox column").toContain(taskDoc);
    }, 30000);

    it("★ listsWithCountsSql: counts incomplete only, and all-done lists do not vanish from drawer", async () => {
        // The number next to "my lists" in the drawer. Both must hold together:
        //   ① definition = incomplete (same source as smart lists) — completed ones in a mixed list do not count;
        //   ② zero-count lists **still appear** — a where filter cannot do that;
        //      an all-done list would vanish entirely, though it is user-created structure.
        const mixed = `Mixed ${Date.now() % 100000}`;
        const allDone = `All done ${Date.now() % 100000}`;

        // A (incomplete) in mixed
        await setAndWaitSql(taskDoc, { [ATTR.list]: mixed });
        // Then two **completed** docs: one in mixed, one only in allDone
        const d1 = await mkDoc("DoneA", "# Completed task\n");
        await setAndWaitSql(d1, { [ATTR.task]: "1", [ATTR.list]: mixed, [ATTR.done]: `${TODAY}0900` });
        const d2 = await mkDoc("DoneB", "# Another completed task\n");
        await setAndWaitSql(d2, { [ATTR.task]: "1", [ATTR.list]: allDone, [ATTR.done]: `${TODAY}0900` });

        const rows = await runSql<{ name: string; c: number }>(listsWithCountsSql());
        const map = new Map(rows.map(r => [r.name, Number(r.c)]));

        expect(map.get(mixed), "Completed task was counted as incomplete").toBe(1);
        expect(map.has(allDone), "All-done list disappeared from drawer").toBe(true);
        expect(map.get(allDone)).toBe(0);

        // Cleanup: later cases need A, so clear list attribute (d1/d2 deleted by afterAll)
        await setAndWaitSql(taskDoc, { [ATTR.list]: "" });
    }, 40000);

    it("listWithCountsSql counts match standalone countsSql", async () => {
        // ⚠️ These are **two separate queries**, exactly the race that code avoids —
        //    if the workspace changes between queries (observed: user creating tasks on phone),
        //    counts naturally mismatch. So **retry** on failure, red only if still mismatched after retries.
        let last: Record<string, number> = {};
        let mine: Record<string, number> = {};
        for (let attempt = 0; attempt < 3; attempt++) {
            const rows = await runSql<Record<string, unknown>>(listWithCountsSql("today", TODAY));
            mine = countsFromRow(rows[0] ?? {});
            const alone = (await runSql<Record<string, number>>(countsSql({ today: TODAY })))[0] ?? {};
            last = alone;
            const same = smartListIds().every(id => mine[id] === Number(alone[id] ?? 0));
            if (same) {
                return;
            }
            await new Promise(r => setTimeout(r, 700));
        }
        for (const id of smartListIds()) {
            expect(mine[id], `${id} (still mismatched after 3 retries — real bug or workspace being modified)`).toBe(Number(last[id] ?? 0));
        }
    });

    it("countsSql matches per-list countSql results (same source, not separately computed)", async () => {
        // ⚠️ This compares **two separate queries**; workspace changes between them naturally mismatch
        //    (observed: user using the phone app at the same time). Retry on failure; red only if still off.
        let last: Record<string, number> = {};
        let mine: Record<string, number> = {};
        for (let attempt = 0; attempt < 3; attempt++) {
            // ⚠️ `countsSql` columns are `today/tomorrow/...` themselves;
            //    `countsFromRow` reads `cnt_*` (`listWithCountsSql`'s alias prefix);
            //    mixing them up reads every number as 0 — hit this myself.
            mine = (await runSql<Record<string, number>>(countsSql({ today: TODAY })))[0] ?? {};
            last = {};
            for (const id of smartListIds()) {
                const r = (await runSql<Record<string, number>>(countSql(id, { today: TODAY })))[0] ?? {};
                last[id] = Number(Object.values(r)[0] ?? 0);
            }
            if (smartListIds().every(id => Number(mine[id] ?? 0) === last[id])) {
                return;
            }
            await new Promise(r => setTimeout(r, 700));
        }
        for (const id of smartListIds()) {
            expect(Number(mine[id] ?? 0), `${id} (still mismatched after 3 retries)`).toBe(last[id]);
        }
    });

    it("board / calendar / done SQL all execute", async () => {
        expect(Array.isArray(await runSql(sqlForView("board", TODAY)))).toBe(true);
        expect(Array.isArray(await runSql(calendarSql("20200101", "20300101")))).toBe(true);
        expect(Array.isArray(await runSql(sqlForView("done", TODAY)))).toBe(true);
    });

    it("**only marked documents count as tasks** — plain docs must not mix in", async () => {
        const rows = await runSql<TaskRow>(listSql("all", { today: TODAY }));
        const mine = toViewTasks(rows, TODAY).filter(t => t.path.startsWith(`/${PREFIX}-`));
        const titles = mine.map(t => t.title);
        expect(titles).toContain(`${PREFIX}-Alpha`);
        expect(titles).toContain(`${PREFIX}-Beta`);
        expect(titles).not.toContain(`${PREFIX}-Gamma`);
    });

    it("title is really readable (doc title is in content, not empty)", async () => {
        const rows = await runSql<TaskRow>(listSql("all", { today: TODAY }));
        const hit = toViewTasks(rows, TODAY).find(t => t.id === taskDoc);
        expect(hit?.title, "Cannot read document title — likely wrong field fetched").toBeTruthy();
    });

    it("★ document title comes from **path**, not `# heading` in body", async () => {
        // Pins real device behavior: createDocWithMd(notebook, path, markdown) uses the last
        // path segment as title; `# View task A` in markdown is just the first body block and
        // **does not** become the document title.
        // The reverse trap is `exportMdContent` — SiYuan **adds an h1 title** on export,
        // so cleanDocBody must strip it (see model/body.ts).
        const rows = await runSql<TaskRow>(listSql("all", { today: TODAY }));
        const hit = toViewTasks(rows, TODAY).find(t => t.id === taskDoc);
        expect(hit?.title).toBe(`${PREFIX}-Alpha`);
        expect(hit?.title).not.toBe("View task Alpha");
    });

    it("attributes are really readable and enter today", { timeout: 20_000 }, async () => {
        await setAndWaitSql(taskDoc, { [ATTR.due]: TODAY, [ATTR.pri]: "1" });
        const rows = await runSql<TaskRow>(listSql("today", { today: TODAY }));
        const hit = rows.find(r => r.id === taskDoc);
        expect(hit, "After setting due today, task should appear in Today").toBeTruthy();
        expect(hit!.pri).toBe("1");
    });

    it("**done state via custom-quipulo-done**: set → gone from open, present in done", { timeout: 20_000 }, async () => {
        await setAndWaitSql(taskDoc, { [ATTR.done]: `${TODAY}1200` });

        const open = await runSql<TaskRow>(listSql("all", { today: TODAY }));
        expect(open.some(r => r.id === taskDoc), "Completed task must not appear in open list").toBe(false);

        const done = await runSql<TaskRow>(sqlForView("done", TODAY));
        expect(done.some(r => r.id === taskDoc), "Completed task should appear in done list").toBe(true);

        // Restore
        await setAndWaitSql(taskDoc, { [ATTR.done]: "" });
    });

    it("abandoned tasks disappear from open/all/calendar views", { timeout: 30_000 }, async () => {
        const b = docs[1];
        const before = Number(((await runSql<Record<string, number>>(countsSql({ today: TODAY })))[0] ?? {}).all ?? 0);
        await setAndWaitSql(b, { [ATTR.due]: TODAY, [ATTR.abandoned]: "1" });
        const all = await runSql<TaskRow>(listSql("all", { today: TODAY }));
        expect(all.some(r => r.id === b), "Abandoned task still appears in All view").toBe(false);
        const today = await runSql<TaskRow>(listSql("today", { today: TODAY }));
        expect(today.some(r => r.id === b), "Abandoned task still appears in Today view").toBe(false);
        const cal = await runSql<TaskRow>(calendarSql("00000000", "99999999"));
        expect(cal.some(r => r.id === b), "Abandoned task still appears in calendar query").toBe(false);
        const after = Number(((await runSql<Record<string, number>>(countsSql({ today: TODAY })))[0] ?? {}).all ?? 0);
        expect(after, "Abandoned task still counted in counts").toBe(before - 1);
        await setAndWaitSql(b, { [ATTR.abandoned]: "", [ATTR.due]: "" });
    });

    it("subtask queries handle apostrophes and LIKE wildcards in the parent path", { timeout: 40_000 }, async () => {
        const parent = await mkDoc("Bob's_plan", "# parent\n");
        const child = await mkDoc(`Bob's_plan/child`, "# child\n");
        await setAndWaitSql(parent, { [ATTR.task]: "1" });
        await setAndWaitSql(child, { [ATTR.task]: "1" });
        let found = false;
        for (let i = 0; i < 30; i++) {
            const kids = await childTasksOf(parent);
            if (kids.some(k => k.id === child)) {
                found = true;
                break;
            }
            await new Promise(r => setTimeout(r, 300));
        }
        expect(found, "Subtask query failed when hpath contains single quote/underscore").toBe(true);
        await expect(childTaskProgress(parent)).resolves.toEqual({ done: 0, total: 1 });
    });

    it("\"today\" includes overdue tasks", { timeout: 20_000 }, async () => {
        const b = docs[1];
        await setAndWaitSql(b, { [ATTR.due]: "20200101" });
        const rows = await runSql<TaskRow>(listSql("today", { today: TODAY }));
        const hit = toViewTasks(rows, TODAY).find(t => t.id === b);
        expect(hit, "Overdue task should appear in Today").toBeTruthy();
        expect(hit!.overdue).toBe(true);
        await setAndWaitSql(b, { [ATTR.due]: "" });
    });
});

/**
 * `⤷ 1/3` on the document info bar.
 *
 * Same as other cases: SQL is really executed by the kernel — unit tests only prove "the string has
 * this", while here we prove "**direct** subtasks, **only tasks count**, completed count matches".
 */
describe.skipIf(!reachable)("V-INT subtask progress: direct + tasks only + correct done count", () => {
    const kids: string[] = [];
    let parent = "";

    beforeAll(async () => {
        if (!reachable) return;
        parent = await createDocWithMd(NB, `/${PREFIX}-ParentProgress`, "# Parent progress\n\nBody.\n") as string;
        docs.push(parent);
        for (const n of ["ChildA", "ChildB", "ChildC"]) {
            const id = await createDocWithMd(NB, `/${PREFIX}-ParentProgress/${n}`, `# ${n}\n`);
            kids.push(id as string);
            docs.push(id as string);
        }
        // A "plain note" mixed underneath: it **must not** count as a subtask
        const note = await createDocWithMd(NB, `/${PREFIX}-ParentProgress/ScratchNote`, "# Scratch note\n");
        docs.push(note as string);
        // Parent + three children = tasks; the note is not
        for (const id of [parent, ...kids]) {
            await setAndWaitSql(id, { [ATTR.task]: "1" });
        }
        // Complete only 1: later cases add more to assert "done rises"
        await setAndWaitSql(kids[0], { [ATTR.done]: `${TODAY}0900` });
    }, 60_000);

    afterAll(async () => {
        // Delete children first, then parent (deleting parent removes subtree, but explicit is cleaner)
        for (const id of [...kids].reverse()) {
            await removeDocByID(id).catch(() => undefined);
        }
    });

    it("3 subtasks, 1 completed → { done: 1, total: 3 } (plain note excluded)", { timeout: 20_000 }, async () => {
        const p = await childTaskProgress(parent);
        expect(p.total, "Count only direct subtasks, and only task documents").toBe(3);
        expect(p.done).toBe(1);
    });

    it("complete one more → done rises", { timeout: 20_000 }, async () => {
        await setAndWaitSql(kids[2], { [ATTR.done]: `${TODAY}1100` });
        const p = await childTaskProgress(parent);
        expect(p).toEqual({ done: 2, total: 3 });
        // Restore so other cases are unaffected
        await setAndWaitSql(kids[0], { [ATTR.done]: "" });
        await setAndWaitSql(kids[2], { [ATTR.done]: "" });
    });

    it("no subtasks → { 0, 0 } (info bar reserves no space)", { timeout: 20_000 }, async () => {
        expect(await childTaskProgress(docs[0])).toEqual({ done: 0, total: 0 });
    });
});
