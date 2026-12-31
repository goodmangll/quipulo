import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { containerRunning, docker, dockerLogs } from "./docker.mjs";
import { SandboxError } from "./errors.mjs";

const UI_ACTIVITY_MARKERS = ["auth success", "serving [/]"];

export function apiUrlOf(sandbox) {
    return `http://127.0.0.1:${sandbox.hostPort}`;
}

export async function apiCall(base, token, path, payload = {}, timeoutMs = 15_000) {
    const url = `${base}${path}`;
    let res;
    try {
        res = await fetch(url, {
            method: "POST",
            headers: {
                "Authorization": `Token ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        return JSON.parse(text);
    } catch (e) {
        throw new SandboxError(`API call ${path} failed: ${e.message}`);
    }
}

export async function reachable(api, timeoutMs = 3_000) {
    try {
        const res = await fetch(`${api}/api/system/version`, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) {
            return null;
        }
        const body = await res.json();
        return body?.code === 0 ? String(body.data ?? "") : null;
    } catch {
        return null;
    }
}

export async function waitReady(api, timeoutMs = 180_000) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
        last = await reachable(api, 2_000);
        if (last != null) {
            return last;
        }
        await new Promise(resolve => setTimeout(resolve, 1_000));
    }
    throw new SandboxError(`${api} did not become ready within ${Math.round(timeoutMs / 1000)}s (last probe: ${last ?? "unreachable"})`);
}

export async function ensureNotebook(api, token, name) {
    const r = await apiCall(api, token, "/api/notebook/lsNotebooks");
    const notebooks = r?.data?.notebooks ?? [];
    if (notebooks.some(n => !n.closed)) {
        return false;
    }
    const created = await apiCall(api, token, "/api/notebook/createNotebook", { name });
    if (created?.code !== 0) {
        throw new SandboxError(`Failed to create notebook '${name}': ${created?.msg ?? JSON.stringify(created)}`);
    }
    return true;
}

export function workspaceToken(workspace) {
    const conf = join(workspace, "conf", "conf.json");
    if (!existsSync(conf)) {
        throw new SandboxError(`Workspace has no conf.json: ${conf} (kernel initialization failed?)`);
    }
    let data;
    try {
        data = JSON.parse(readFileSync(conf, "utf8"));
    } catch (e) {
        throw new SandboxError(`Cannot read ${conf}: ${e.message}`);
    }
    const token = String(data?.api?.token ?? "").trim();
    if (!token) {
        throw new SandboxError(`${conf} has no api.token`);
    }
    return token;
}

export function bazaarTrust(workspace) {
    const conf = join(workspace, "conf", "conf.json");
    if (!existsSync(conf)) {
        return false;
    }
    try {
        return Boolean(JSON.parse(readFileSync(conf, "utf8"))?.bazaar?.trust);
    } catch {
        return false;
    }
}

/**
 * Must run while the container is stopped: SiYuan writes its in-memory conf back on exit,
 * overwriting edits made to conf.json while it is running.
 */
export function writePluginTrust(workspace) {
    const conf = join(workspace, "conf", "conf.json");
    const data = JSON.parse(readFileSync(conf, "utf8"));
    data.bazaar = { ...(data.bazaar ?? {}), trust: true };
    writeFileSync(conf, `${JSON.stringify(data, null, 2)}\n`);
}

export function petalsPath(workspace) {
    return join(workspace, "data", "storage", "petal", "petals.json");
}

export function discoverPluginNames(workspace) {
    const dir = join(workspace, "data", "plugins");
    if (!existsSync(dir)) {
        return [];
    }
    const names = [];
    for (const name of readdirSync(dir).sort()) {
        const manifest = join(dir, name, "plugin.json");
        if (!existsSync(manifest)) {
            continue;
        }
        try {
            const pluginName = JSON.parse(readFileSync(manifest, "utf8"))?.name;
            if (typeof pluginName === "string" && pluginName) {
                names.push(pluginName);
            }
        } catch {
            // Ignore unreadable manifests; kernel would ignore them too
        }
    }
    return names;
}

export function readPetals(workspace) {
    const file = petalsPath(workspace);
    if (!existsSync(file)) {
        return [];
    }
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8"));
        return Array.isArray(parsed) ? parsed.filter(item => item && typeof item === "object") : [];
    } catch {
        return [];
    }
}

export function enabledPlugins(workspace) {
    const state = {};
    for (const item of readPetals(workspace)) {
        if (typeof item.name === "string") {
            state[item.name] = Boolean(item.enabled);
        }
    }
    return state;
}

export function disabledPlugins(workspace) {
    const state = enabledPlugins(workspace);
    return discoverPluginNames(workspace).filter(name => !state[name]);
}

export function writePluginsEnabled(workspace, names) {
    const byName = new Map();
    for (const item of readPetals(workspace)) {
        if (typeof item.name === "string") {
            byName.set(item.name, item);
        }
    }
    for (const name of names) {
        const existing = byName.get(name) ?? { name };
        existing.enabled = true;
        byName.set(name, existing);
    }
    const file = petalsPath(workspace);
    mkdirSync(join(workspace, "data", "storage", "petal"), { recursive: true });
    writeFileSync(file, `${JSON.stringify([...byName.values()], null, "\t")}\n`);
}

export async function loadedPetals(sandbox) {
    try {
        const r = await apiCall(apiUrlOf(sandbox), sandbox.token, "/api/petal/loadPetals", { frontend: "browser-desktop" });
        return (r?.data ?? [])
            .map(item => item?.name)
            .filter(name => typeof name === "string" && name.length > 0);
    } catch {
        return [];
    }
}

function sameNames(a, b) {
    const left = a.filter(Boolean).sort();
    const right = b.filter(Boolean).sort();
    return left.length === right.length && left.every((value, index) => value === right[index]);
}

/**
 * Ensure the sandbox can load local plugins. Two independent switches matter:
 * 1. `conf.json` `bazaar.trust` (read only at container start; edit while stopped)
 * 2. `petals.json` `enabled` (new workspaces start with `[]`)
 * Always verify via `loadPetals`, not just file state or API code 0.
 */
export async function pluginsStep(sandbox) {
    const ws = sandbox.workspace;
    const names = discoverPluginNames(ws);
    let off = disabledPlugins(ws);
    const api = apiUrlOf(sandbox);

    if (bazaarTrust(ws) && off.length === 0) {
        const loaded = await loadedPetals(sandbox);
        if (names.length === 0 || sameNames(loaded, names)) {
            return loaded;
        }
        console.log("  Warning: kernel did not load installed plugins (stale in-memory trust) - restarting it to recover");
    } else if (bazaarTrust(ws) && off.length > 0) {
        for (const name of off) {
            await apiCall(api, sandbox.token, "/api/petal/setPetalEnabled", { packageName: name, enabled: true });
        }
        const loaded = await loadedPetals(sandbox);
        if (sameNames(loaded, names)) {
            console.log(`  Enabled local plugin(s): ${names.join(", ")}`);
            return loaded;
        }
        console.log("  Warning: API reported success but kernel did not load plugins yet - restarting it to recover");
    }

    const wasRunning = containerRunning(sandbox.container);
    if (wasRunning) {
        docker(["stop", sandbox.container], { check: false });
    }
    if (!bazaarTrust(ws)) {
        writePluginTrust(ws);
        console.log("  Enabled plugin trust (bazaar.trust=true) - without it the kernel ignores data/plugins");
    }
    off = disabledPlugins(ws);
    if (off.length > 0) {
        writePluginsEnabled(ws, off);
        console.log(`  Enabled local plugin(s): ${off.join(", ")}`);
    }
    if (wasRunning) {
        docker(["start", sandbox.container]);
        await waitReady(api);
        sandbox.token = workspaceToken(ws);
    }
    return loadedPetals(sandbox);
}

export function establishedConnections(port) {
    const out = runSs(["-Htn", "state", "established", "sport", "=", `:${port}`]);
    return out.split(/\r?\n/).filter(line => line.trim()).length;
}

export function recentConnection(port) {
    const out = runSs(["-Htn", "state", "time-wait", "sport", "=", `:${port}`]);
    return out.split(/\r?\n/).some(line => line.trim());
}

function runSs(args) {
    const r = spawnSync("ss", args, { encoding: "utf8" });
    return r.status === 0 ? (r.stdout ?? "") : "";
}

export function uiLogActivity(container) {
    const logs = dockerLogs(container);
    let latest = null;
    for (const line of logs.split(/\r?\n/)) {
        const stamp = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))/);
        if (!stamp || !UI_ACTIVITY_MARKERS.some(marker => line.includes(marker))) {
            continue;
        }
        const epoch = Math.floor(Date.parse(stamp[1]) / 1000);
        if (Number.isFinite(epoch)) {
            latest = latest == null ? epoch : Math.max(latest, epoch);
        }
    }
    return latest;
}

export function effectiveLastUsed(sandbox) {
    let best = sandbox.lastUsedAt;
    let why = "sandbox operation";
    const logTs = uiLogActivity(sandbox.container);
    if (logTs != null && logTs > best) {
        best = logTs;
        why = "kernel UI log activity";
    }
    if (establishedConnections(sandbox.hostPort) > 0) {
        const now = Math.floor(Date.now() / 1000);
        if (now > best) {
            best = now;
            why = "active port connection";
        }
    } else if (recentConnection(sandbox.hostPort)) {
        const now = Math.floor(Date.now() / 1000);
        if (now > best) {
            best = now;
            why = "recent port connection (TIME-WAIT)";
        }
    }
    return { at: best, reason: why };
}
