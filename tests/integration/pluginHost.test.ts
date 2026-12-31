import type { HostDeps } from "../../apps/plugin/src/plugin/hosts";
import { ATTR } from "@quipulo/core/model/attrs";
import { zhI18n } from "@quipulo/i18n";
import { createDocWithMd, getTaskAttrs, removeDocByID, runSql, setBlockAttrs, setTransport } from "@quipulo/siyuan-client/api/blocks";
import { setAttrsAndWait } from "@quipulo/siyuan-client/api/views";
import { createViewNav } from "@quipulo/ui/views/viewNav";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildViewHost } from "../../apps/plugin/src/plugin/hosts";
import { describeKernelTarget, failIfKernelRequired, kernelTarget } from "../support/kernelTarget";

/**
 * Do the three actions behind the inline "⋯" menu actually write to a **real kernel**?
 *
 * Why this group exists: expanding `ViewHost` requires a real-kernel integration test — in unit
 * tests the host is a double, and **a double never tells you the attribute name is wrong**.
 *
 * Assertion criteria:
 *   · Attributes always go through the **SQL `attributes` table** (the table view queries actually
 *     read; `/api/attr/getBlockAttrs` only proves the memory tree has a value, not that "views see it");
 *   · `removeTask` writes no attribute; it deletes the **document** (into SiYuan trash),
 *     so assert "doc block gone + its attribute rows gone", not an attribute value.
 *
 * Which kernel to hit is decided in one place by `tests/support/kernelTarget.ts`; skip group with reason when unreachable.
 */
const target = kernelTarget();
const API = target.api ?? "";
const TOKEN = target.token ?? "";
const PREFIX = "__quipulo_phost__";

// Kernel round-trips slow down when other sessions run locally — relax timeout, or failures mean "busy machine"
vi.setConfig({ testTimeout: 60_000 });

let reachable = false;
let NB = "";
const created: string[] = [];

if (target.configError) {
    console.warn(`[phost:int] ${target.configError}`);
}

async function kernel(url: string, data?: Record<string, unknown>) {
    const res = await fetch(API + url, {
        method: "POST",
        headers: { "Authorization": `Token ${TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(data ?? {}),
    });
    return (await res.json()) as { code: number; msg?: string; data: unknown };
}

async function pickNotebook(): Promise<string> {
    const body = await kernel("/api/notebook/lsNotebooks");
    const notebooks = (body.data as { notebooks?: { id: string; closed?: boolean }[] })?.notebooks ?? [];
    return notebooks.find(n => !n.closed)?.id ?? "";
}

if (TOKEN) {
    try {
        const probe = await fetch(`${API}/api/system/version`, { headers: { Authorization: `Token ${TOKEN}` } });
        if (probe.ok) {
            NB = await pickNotebook();
            reachable = !!NB;
        }
    } catch {
        reachable = false;
    }
}
failIfKernelRequired(reachable, target);
if (!reachable) {
    console.warn(`[phost:int] skipped: kernel unreachable or no open notebook (${describeKernelTarget(target)})`);
} else {
    console.log(`[phost:int] Kernel reachable: ${describeKernelTarget(target)}, using notebook ${NB}`);
    setTransport(kernel);
}

/** Host deps: only a few session methods are touched on this path; others are stubs */
function deps(): HostDeps {
    return {
        i18n: zhI18n,
        session: {
            currentBlockId: async () => null,
            openTab: vi.fn(),
        },
        viewNav: createViewNav("today"),
        selectView: vi.fn(),
        todayStr: () => "20261015",
        eventBus: { on: vi.fn(), off: vi.fn() },
        openBlock: vi.fn(),
        toggleDone: vi.fn(),
        createTask: vi.fn(),
        defaultLocation: vi.fn(async () => null),
        promoteToTask: vi.fn(),
        forgetTask: vi.fn(),
        toast: vi.fn(),
        errorToast: vi.fn(),
    };
}

/** Value of an attribute in the `attributes` table; empty string when no row exists */
async function attrInSql(id: string, name: string): Promise<string> {
    const rows = await runSql<{ v: string | null }>(
        `select (select value from attributes where block_id=b.id and name='${name}') as v
           from blocks b where b.id='${id}' limit 1`,
    );
    return rows[0]?.v ?? "";
}

/** Poll until SQL shows the expected value (SQL index lags ~2.5s; cannot assert immediately after write) */
async function untilAttr(id: string, name: string, want: string, ms = 20_000): Promise<string> {
    const deadline = Date.now() + ms;
    let got = await attrInSql(id, name);
    while (got !== want && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 250));
        got = await attrInSql(id, name);
    }
    return got;
}

/** Create a task document (= one task) and wait for `custom-quipulo-task=1` in SQL */
async function newTaskDoc(title: string): Promise<string> {
    const id = await createDocWithMd(NB, `/${PREFIX}${title}`, "");
    if (!id) {
        throw new Error("Failed to create test document");
    }
    created.push(id);
    await setAttrsAndWait(id, { [ATTR.task]: "1" }, ATTR.task, "1");
    await untilAttr(id, ATTR.task, "1");
    return id;
}

beforeAll(async () => {
    if (!reachable) {
        return;
    }
    // Clear leftovers from a previous crashed run (they distort other integration test counts in shared workspace)
    for (const r of await runSql<{ id: string }>(`select id from blocks where type='d' and hpath like '%${PREFIX}%'`)) {
        await removeDocByID(r.id);
    }
});

afterAll(async () => {
    if (!reachable) {
        return;
    }
    for (const id of created) {
        try {
            await removeDocByID(id);
        } catch {
            console.warn("[phost:int] Cleanup failed:", id);
        }
    }
    for (const r of await runSql<{ id: string }>(`select id from blocks where type='d' and hpath like '%${PREFIX}%'`)) {
        try {
            await removeDocByID(r.id);
        } catch {
            /* ignore */
        }
    }
});

describe.skipIf(!reachable)("P15 three inline menu actions (real kernel · real attributes table)", () => {
    it("setPin(true) → attributes has custom-quipulo-pin=1; setPin(false) → clears it", async () => {
        const host = buildViewHost(deps());
        const id = await newTaskDoc(`pin-${Date.now()}`);

        await host.setPin(id, true);
        // Both memory tree (what host waits for internally) and SQL table must agree
        expect((await getTaskAttrs(id))[ATTR.pin]).toBe("1");
        expect(await untilAttr(id, ATTR.pin, "1")).toBe("1");

        await host.setPin(id, false);
        expect((await getTaskAttrs(id))[ATTR.pin] ?? "").toBe("");
        // Empty string = delete attribute: SQL value returns to empty
        expect(await untilAttr(id, ATTR.pin, "")).toBe("");
    });

    it("★ setAbandon(true) → attributes abandoned=1, but **doc still exists** (abandon ≠ delete)", async () => {
        const host = buildViewHost(deps());
        const id = await newTaskDoc(`abandon-${Date.now()}`);

        await host.setAbandon(id, true);
        expect(await untilAttr(id, ATTR.abandoned, "1")).toBe("1");

        const doc = await runSql<{ id: string }>(`select id from blocks where id='${id}' and type='d'`);
        expect(doc, "Abandoning should not delete the document").toHaveLength(1);

        // Un-abandoning must return to clean state (otherwise abandon is one-way)
        await host.setAbandon(id, false);
        expect(await untilAttr(id, ATTR.abandoned, "")).toBe("");
    });

    it("removeTask → doc block gone along with its attribute rows (deletes doc, not one block)", async () => {
        const host = buildViewHost(deps());
        const id = await newTaskDoc(`del-${Date.now()}`);
        // Write one attribute first: proves rows disappeared **with the doc**, not never written
        await setBlockAttrs(id, { [ATTR.pri]: "1" });
        expect(await untilAttr(id, ATTR.pri, "1")).toBe("1");

        await host.removeTask(id);
        created.splice(created.indexOf(id), 1); // already deleted; afterAll need not delete again

        const deadline = Date.now() + 20_000;
        let left: { id: string }[] = [];
        while (Date.now() < deadline) {
            left = await runSql<{ id: string }>(`select id from blocks where id='${id}'`);
            if (left.length === 0) {
                break;
            }
            await new Promise(r => setTimeout(r, 250));
        }
        expect(left, "Document block still exists after removeTask").toHaveLength(0);

        const attrs = await runSql<{ block_id: string }>(
            `select block_id from attributes where block_id='${id}'`,
        );
        expect(attrs, "Document is gone but attribute rows remain — views would read a ghost task").toHaveLength(0);
    });
});
