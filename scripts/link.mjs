#!/usr/bin/env node
/**
 * Copy build artifacts + runtime files into the SiYuan plugin directory and make sure the plugin is **enabled** in SiYuan.
 *
 * Note: **it must be a real directory; SiYuan does not recognize symlinks** (os.ReadDir does not follow them).
 * Usage: pnpm build && node scripts/link.mjs
 *
 * ★ Why call the kernel API at the end: in SiYuan, "installed" and "enabled" are two different things.
 *   In a fresh workspace `data/storage/petal/petals.json` is `[]` — files are copied and
 *   `/api/bazaar/getInstalledPlugin` lists the plugin, but `loadPetals` skips it because
 *   `enabled=false`: no icon, no tab, **and not a single log line**. So "deployed" and "visible
 *   to the user" are separated by a manual click on "Enable" — which is exactly the step worth
 *   automating: copying the plugin in is only to make it run.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { resolveSiyuanTargetForWorktree } from "./sandbox/lib/target.mjs";

const NAME = "siyuan-plugin-quipulo";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Plugin host directory — artifacts and bundled assets live here */
const app = join(root, "apps/plugin");
const target = resolveSiyuanTargetForWorktree({ worktree: root });

if (target.configError) {
    console.warn(`⚠ ${target.configError}`);
}

function findWorkspace() {
    if (target.workspace) {
        return target.workspace;
    }
    const detail = target.missingReason ?? "No SiYuan target configured.";
    console.error(
        `SiYuan workspace not found: ${detail}\n`
        + "Configure it in one of these ways:\n"
        + "  · Linked worktree: run pnpm sandbox create inside the linked worktree\n"
        + "  · Manual: write {\"siyuanWorkspace\": \"/path/to/SiYuan\"} to .local/siyuan.json\n"
        + "  · Environment: SIYUAN_WORKSPACE=/path/to/SiYuan pnpm build\n"
        + "(.local/ is gitignored; see docs/local-testing.md for details)",
    );
    process.exit(1);
}

const dest = join(findWorkspace(), "data", "plugins", NAME);

if (!existsSync(join(app, "dist/index.js"))) {
    console.error("apps/plugin/dist/index.js does not exist; run pnpm build first");
    process.exit(1);
}

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });

for (const f of ["plugin.json", "icon.png", "preview.png", "README.md", "README.zh_CN.md"]) {
    cpSync(join(app, f), join(dest, f));
}
if (existsSync(join(app, "screenshots"))) {
    cpSync(join(app, "screenshots"), join(dest, "screenshots"), { recursive: true });
}
cpSync(join(app, "dist/index.js"), join(dest, "index.js"));
if (existsSync(join(app, "dist/kernel.js"))) {
    cpSync(join(app, "dist/kernel.js"), join(dest, "kernel.js"));
}
cpSync(join(app, "i18n"), join(dest, "i18n"), { recursive: true });

console.log("Synced to", dest);

/**
 * Enable the freshly copied plugin when an explicit kernel endpoint is configured
 * (environment, sandbox binding, or `.local/siyuan.json`). Primary-worktree defaults
 * alone (API 6807 + default token file) only copy files and leave enablement to SiYuan.
 *
 * Never **blocks the build**: if the kernel is down it only prints a warning; this is best-effort
 * "make it run", not a build prerequisite.
 */
async function ensureEnabled() {
    if (!target.api || !target.token) {
        return;
    }
    if (target.apiSource === "default" || target.apiSource === "none") {
        return;
    }
    const api = target.api.replace(/\/+$/, "");
    const token = target.token;
    const name = JSON.parse(readFileSync(join(dest, "plugin.json"), "utf8")).name;
    try {
        const r = await fetch(`${api}/api/petal/setPetalEnabled`, {
            method: "POST",
            headers: { "Authorization": `Token ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ packageName: name, enabled: true }),
            signal: AbortSignal.timeout(8000),
        });
        const body = await r.json();
        if (body.code !== 0) {
            console.warn(`⚠ Kernel ${api} refused to enable "${name}": ${body.msg} — the plugin may not appear in SiYuan`);
        } else {
            console.log(`Ensured ${name} is enabled in SiYuan (${api})`);
        }
    } catch (e) {
        console.warn(`⚠ Could not reach kernel ${api} (${e.message}) — files were copied, but enablement was not confirmed; the plugin may not be visible in SiYuan`);
    }
}

await ensureEnabled();
