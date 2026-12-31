import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { stateDirFor } from "./config.mjs";
import { SandboxError } from "./errors.mjs";
import { canonicalPath, resolveRepoContext } from "./git.mjs";

export const DEFAULT_API = "http://127.0.0.1:6807";
export const MANUAL_TARGET_FILENAME = "siyuan.json";

export function manualTargetPath(worktree) {
    return join(worktree, ".local", MANUAL_TARGET_FILENAME);
}

function nonEmpty(value) {
    if (typeof value !== "string") {
        return null;
    }
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
}

function firstOf(candidates) {
    for (const [value, source] of candidates) {
        if (value != null && value !== "") {
            return { value, source };
        }
    }
    return { value: null, source: "none" };
}

/** Read the optional hand-written per-worktree target file `.local/siyuan.json`. */
export function normalizeWorkspacePath(value, baseDir = process.cwd()) {
    if (typeof value !== "string" || !value.trim()) {
        throw new SandboxError("--workspace requires a non-empty path");
    }
    let raw = value.trim();
    if (raw === "~" || raw.startsWith("~/")) {
        raw = join(homedir(), raw.slice(1));
    }
    const absolute = resolve(baseDir, raw);
    if (!existsSync(absolute)) {
        throw new SandboxError(`Workspace path does not exist: ${absolute}`);
    }
    if (!statSync(absolute).isDirectory()) {
        throw new SandboxError(`Workspace path is not a directory: ${absolute}`);
    }
    return absolute;
}

export function normalizeApiUrl(value) {
    if (typeof value !== "string" || !value.trim()) {
        throw new SandboxError("--api requires a non-empty http(s) URL");
    }
    let parsed;
    try {
        parsed = new URL(value.trim());
    } catch {
        throw new SandboxError(`Invalid API URL: ${value}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new SandboxError(`API URL must use http:// or https://: ${value}`);
    }
    if (parsed.search || parsed.hash) {
        throw new SandboxError(`API URL must not contain a query or hash: ${value}`);
    }
    return parsed.toString().replace(/\/+$/, "");
}

function normalizeToken(value) {
    if (typeof value !== "string" || !value.trim()) {
        throw new SandboxError("--token requires a non-empty token");
    }
    return value.trim();
}

/** Write/merge the tool-managed `.local/siyuan.json` atomically with mode 0600. */
export function writeManualTarget(worktree, patch = {}, { baseDir = worktree } = {}) {
    const existing = readManualTarget(worktree);
    if (existing.error) {
        throw new SandboxError(`${existing.error} (fix or clear it before setting fields)`);
    }
    const next = { ...(existing.data ?? {}) };
    let changed = false;
    if (patch.workspace !== undefined) {
        next.siyuanWorkspace = normalizeWorkspacePath(patch.workspace, baseDir);
        changed = true;
    }
    if (patch.api !== undefined) {
        next.siyuanApi = normalizeApiUrl(patch.api);
        changed = true;
    }
    if (patch.token !== undefined) {
        next.siyuanToken = normalizeToken(patch.token);
        changed = true;
    }
    if (!changed) {
        throw new SandboxError("Nothing to set; provide --workspace, --api, and/or --token");
    }
    const file = manualTargetPath(worktree);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = join(dirname(file), `.siyuan.json.tmp-${process.pid}-${Date.now()}`);
    try {
        writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
        chmodSync(tmp, 0o600);
        renameSync(tmp, file);
        chmodSync(file, 0o600);
    } finally {
        if (existsSync(tmp)) {
            unlinkSync(tmp);
        }
    }
    return next;
}

/** Delete the optional manual target file; returns true when it existed. */
export function clearManualTarget(worktree) {
    const file = manualTargetPath(worktree);
    if (!existsSync(file)) {
        return false;
    }
    unlinkSync(file);
    return true;
}

export function readManualTarget(worktree) {
    const path = manualTargetPath(worktree);
    if (!existsSync(path)) {
        return { data: null, error: null, path };
    }
    try {
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { data: null, error: `${path} must contain a JSON object`, path };
        }
        return { data: parsed, error: null, path };
    } catch (e) {
        return { data: null, error: `Cannot read ${path}: ${e.message}`, path };
    }
}

/**
 * Find the sandbox bound to a worktree by scanning shared sandbox metadata.
 * Binding is derived from state; no per-worktree pointer file is written by the tool.
 */
export function findSandboxBinding(stateDir, worktreePath) {
    const root = join(stateDir, "sandboxes");
    if (!existsSync(root)) {
        return null;
    }
    const wanted = canonicalPath(worktreePath);
    for (const name of readdirSync(root).sort()) {
        if (name.startsWith(".")) {
            continue;
        }
        const file = join(root, name, ".sandbox.json");
        if (!existsSync(file)) {
            continue;
        }
        let data;
        try {
            data = JSON.parse(readFileSync(file, "utf8"));
        } catch {
            continue;
        }
        if (data == null || typeof data !== "object" || typeof data.worktree !== "string") {
            continue;
        }
        if (canonicalPath(data.worktree) !== wanted) {
            continue;
        }
        const port = Number(data.hostPort);
        if (!data.workspace || !data.token || !Number.isFinite(port)) {
            continue;
        }
        return {
            name: typeof data.name === "string" && data.name ? data.name : name,
            workspace: data.workspace,
            api: `http://127.0.0.1:${port}`,
            token: data.token,
        };
    }
    return null;
}

export function readDefaultTokenFile(home = homedir()) {
    const file = join(home, ".config", "siyuan", "api-token");
    if (!existsSync(file)) {
        return null;
    }
    try {
        return nonEmpty(readFileSync(file, "utf8"));
    } catch {
        return null;
    }
}

export function probeDefaultWorkspace(home = homedir()) {
    for (const name of ["SiYuan", "siyuan", "Documents/SiYuan"]) {
        const candidate = join(home, name);
        if (existsSync(join(candidate, "data", "plugins"))) {
            return candidate;
        }
    }
    return null;
}

/**
 * Pure target resolution, unit-tested here and reused by every script.
 *
 * Precedence per field: environment > sandbox binding > manual `.local/siyuan.json` > defaults.
 * Defaults (6807 / default token file / probed workspace) are allowed only in the primary
 * worktree or when an explicit target exists; a bare linked worktree resolves to no target
 * instead of silently hitting the daily production workspace.
 */
export function resolveSiyuanTarget({
    env = {},
    isPrimary = true,
    binding = null,
    manual = null,
    manualError = null,
    defaultToken = null,
    defaultWorkspace = null,
} = {}) {
    const envWorkspace = nonEmpty(env.SIYUAN_WORKSPACE);
    const envApi = nonEmpty(env.SIYUAN_API_URL) ?? nonEmpty(env.SIYUAN_URL);
    const envToken = nonEmpty(env.SIYUAN_API_TOKEN) ?? nonEmpty(env.SIYUAN_TOKEN);

    const manualObj = manual != null && typeof manual === "object" && !Array.isArray(manual) ? manual : null;
    const manualWorkspace = nonEmpty(manualObj?.siyuanWorkspace);
    const manualApi = nonEmpty(manualObj?.siyuanApi);
    const manualToken = nonEmpty(manualObj?.siyuanToken);

    const bindingPort = Number(binding?.hostPort);
    const bindingApi = nonEmpty(binding?.api) ?? (Number.isFinite(bindingPort) ? `http://127.0.0.1:${bindingPort}` : null);
    const bindingWorkspace = nonEmpty(binding?.workspace);
    const bindingToken = nonEmpty(binding?.token);

    const hasExplicitTarget = Boolean(
        envWorkspace || envApi || envToken
        || bindingWorkspace || bindingApi || bindingToken
        || manualWorkspace || manualApi || manualToken,
    );
    const allowDefaults = Boolean(isPrimary) || hasExplicitTarget;

    const workspacePick = firstOf([
        [envWorkspace, "env"],
        [bindingWorkspace, "sandbox"],
        [manualWorkspace, "config"],
        [allowDefaults ? nonEmpty(defaultWorkspace) : null, "default"],
    ]);
    const apiPick = firstOf([
        [envApi, "env"],
        [bindingApi, "sandbox"],
        [manualApi, "config"],
        [allowDefaults ? DEFAULT_API : null, "default"],
    ]);
    const tokenPick = firstOf([
        [envToken, "env"],
        [bindingToken, "sandbox"],
        [manualToken, "config"],
        [allowDefaults ? nonEmpty(defaultToken) : null, "file"],
    ]);

    let missingReason = null;
    if (!isPrimary && !hasExplicitTarget) {
        missingReason = "Linked worktree has no sandbox binding and no .local/siyuan.json target; "
            + "run 'pnpm sandbox create' or configure the target.";
    } else if (!apiPick.value || !tokenPick.value) {
        const missing = [];
        if (!apiPick.value) {
            missing.push("API endpoint");
        }
        if (!tokenPick.value) {
            missing.push("API token");
        }
        missingReason = `Missing SiYuan ${missing.join(" and ")}; configure .local/siyuan.json or SIYUAN_* env vars.`;
    }

    return {
        workspace: workspacePick.value,
        workspaceSource: workspacePick.source,
        api: apiPick.value,
        apiSource: apiPick.source,
        token: tokenPick.value,
        tokenSource: tokenPick.source,
        bindingName: binding?.name ?? null,
        configError: manualError ?? null,
        missingReason,
        isPrimary: Boolean(isPrimary),
    };
}

/** Runtime entry: discover current worktree, binding, manual config, and defaults. */
export function resolveSiyuanTargetForWorktree({
    worktree = process.cwd(),
    env = process.env,
    home = homedir(),
} = {}) {
    const ctx = resolveRepoContext(worktree);
    const isPrimary = canonicalPath(ctx.current.path) === canonicalPath(ctx.mainRoot);
    const stateDir = stateDirFor(ctx.mainRoot);
    const binding = findSandboxBinding(stateDir, ctx.current.path);
    const manual = readManualTarget(ctx.current.path);
    const target = resolveSiyuanTarget({
        env,
        isPrimary,
        binding,
        manual: manual.data,
        manualError: manual.error,
        defaultToken: readDefaultTokenFile(home),
        defaultWorkspace: probeDefaultWorkspace(home),
    });
    return {
        ...target,
        worktree: ctx.current.path,
        mainRoot: ctx.mainRoot,
    };
}
