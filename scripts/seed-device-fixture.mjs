#!/usr/bin/env node
/**
 * Seed one "today" task for device E2E (idempotent).
 *
 *   node scripts/seed-device-fixture.mjs
 *
 * ## Why it is needed
 *
 * Flows that need an existing task (currently `09-note-entry.yaml`) assume one is already present;
 * the others fall back to the `create-one` subflow. Seeding one directly makes the device gate
 * deterministic from a fresh workspace.
 *
 * Especially in CI: the kernel started by `pnpm sandbox ci up` is a **fresh workspace** with zero tasks.
 *
 * This writes directly per the `docs/attribute-schema.md` contract:
 *   task = document (`type='d'`) + `custom-quipulo-task=1` + `custom-quipulo-due=yyyyMMdd`.
 *
 * Idempotent: exits (0) immediately if a "today" task exists, so it never accumulates.
 * **No "done" seed**: that would blur assertions beyond "today".
 */
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { resolveSiyuanTargetForWorktree } from "./sandbox/lib/target.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolveSiyuanTargetForWorktree({ worktree: ROOT });
if (!target.api || !target.token) {
    console.error(`Cannot resolve kernel target: ${target.missingReason ?? target.configError ?? "no SiYuan target configured"}`);
    process.exit(2);
}
const { api: url, token } = target;
const call = async (path, body = {}) => {
    const res = await fetch(url + path, {
        method: "POST",
        headers: { "Authorization": `Token ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    return res.json();
};

const today = (() => {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
})();

const TITLE = "Self-test seed task";

/** Is there already a task due today? */
async function existing() {
    const r = await call("/api/query/sql", {
        stmt: `select id from blocks where type='d' and ial like '%custom-quipulo-task%' and ial like '%${today}%'`,
    });
    return (r?.data ?? []).filter(x => x?.id).map(x => x.id);
}

let ids = await existing();
if (ids.length > 0) {
    console.log(`Found ${ids.length} tasks due today; no seed needed: ${ids[0]}`);
} else {
    const nb = await call("/api/notebook/lsNotebooks");
    const notebook = (nb?.data?.notebooks ?? [])[0]?.id;
    if (!notebook) {
        console.error(
            `No notebook in the kernel; cannot seed (response: ${JSON.stringify(nb).slice(0, 200)})\n`
            + "  Start a fresh kernel with `pnpm sandbox ci up` or `pnpm sandbox create`; it creates one automatically.",
        );
        process.exit(1);
    }
    const doc = await call("/api/filetree/createDocWithMd", {
        notebook,
        path: `/${TITLE}-${Date.now()}`,
        markdown: TITLE,
    });
    const id = doc?.data;
    if (!id) {
        console.error(`Failed to create document: ${JSON.stringify(doc).slice(0, 300)}`);
        process.exit(1);
    }
    // ★ Rename the doc to clean TITLE: `createDocWithMd` uses the **last path segment** as the doc name,
    //   and the path includes a timestamp (to avoid collisions) — without clearing it, the task title
    //   would be "selftest seed task-179193567094" and device flow title assertions would have a varying tail
    //   (observed in practice). `/api/filetree/renameDoc` requires notebook on SiYuan 3.9.1, so use renameDocByID.
    const renamed = await call("/api/filetree/renameDocByID", { id, title: TITLE });
    if (renamed?.code !== 0) {
        console.warn(`Failed to rename document (non-fatal; title will include a timestamp): ${renamed?.msg ?? JSON.stringify(renamed)}`);
    }

    const attrs = await call("/api/attr/setBlockAttrs", {
        id,
        attrs: { "custom-quipulo-task": "1", "custom-quipulo-due": today, "custom-quipulo-pri": "2" },
    });
    if (attrs?.code !== 0) {
        console.error(`Failed to write attributes: ${JSON.stringify(attrs).slice(0, 300)}`);
        process.exit(1);
    }
    console.log(`Seeded task ${id} (due=${today})`);

    // The kernel's SQL index is async (repo hard constraint); wait until visible, or an immediately
    // starting device flow will not see it
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        ids = await existing();
        if (ids.length > 0) {
            break;
        }
        await new Promise(r => setTimeout(r, 500));
    }
    if (ids.length === 0) {
        console.error("Seeded task not visible after 20 seconds (SQL index lag?)");
        process.exit(1);
    }
    console.log(`✓ Task visible: ${ids[0]}`);
}
