import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
    appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync,
    rmSync, statfsSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import {
    auditLogPath, envForSandbox, ephemeralCiDir, readStateConfig, RESERVED_PORTS,
    sandboxDirFor, stateDirFor, trashDirFor,
} from "./config.mjs";
import {
    containerExists, containerPort, containerRunning, docker, findOnPath, imageDigest, requireTool,
    runInherit, sandboxContainers, startContainer,
} from "./docker.mjs";
import { SandboxError } from "./errors.mjs";
import {
    branchOf, canonicalPath, findRegisteredWorktree, isPrimaryWorktree, sanitizeName,
} from "./git.mjs";
import { allocatePort } from "./ports.mjs";
import {
    apiUrlOf, disabledPlugins, discoverPluginNames, effectiveLastUsed, ensureNotebook,
    pluginsStep, reachable, waitReady, workspaceToken,
} from "./siyuan.mjs";
import {
    clearManualTarget, findSandboxBinding, manualTargetPath, normalizeApiUrl, readManualTarget,
    resolveSiyuanTargetForWorktree, writeManualTarget,
} from "./target.mjs";

const META_FILE = ".sandbox.json";

function nowSec() {
    return Math.floor(Date.now() / 1000);
}

function formatJson(value) {
    return `${JSON.stringify(value, null, 2)}\n`;
}

export function containerNameFor(repoId, name) {
    return `quipulo-sbx-${repoId}-${name}`;
}

export function sandboxMetaPath(dir) {
    return join(dir, META_FILE);
}

export function loadSandboxFromDir(dir, fallbackName = "") {
    const file = sandboxMetaPath(dir);
    if (!existsSync(file)) {
        return null;
    }
    let data;
    try {
        data = JSON.parse(readFileSync(file, "utf8"));
    } catch {
        return null;
    }
    if (data == null || typeof data !== "object" || Array.isArray(data)) {
        return null;
    }
    return {
        ...data,
        name: typeof data.name === "string" && data.name ? data.name : fallbackName,
        dir,
    };
}

export function saveSandbox(sandbox) {
    mkdirSync(sandbox.dir, { recursive: true });
    const { dir, ...data } = sandbox;
    const file = sandboxMetaPath(dir);
    writeFileSync(file, formatJson(data), { mode: 0o600 });
    chmodSync(file, 0o600);
}

export function loadSandboxes(stateDir) {
    const root = join(stateDir, "sandboxes");
    if (!existsSync(root)) {
        return [];
    }
    const out = [];
    for (const name of readdirSync(root).sort()) {
        if (name.startsWith(".")) {
            continue;
        }
        const dir = join(root, name);
        const sb = loadSandboxFromDir(dir, name);
        if (sb) {
            out.push(sb);
        }
    }
    return out;
}

export function getSandbox(stateDir, name) {
    const dir = sandboxDirFor(stateDir, name);
    const sb = loadSandboxFromDir(dir, name);
    if (!sb) {
        throw new SandboxError(`No sandbox named '${name}' (run 'pnpm sandbox list')`);
    }
    return sb;
}

export function touchSandbox(sandbox) {
    sandbox.lastUsedAt = nowSec();
    saveSandbox(sandbox);
}

export function audit(stateDir, action, name = "-", detail = "") {
    mkdirSync(stateDir, { recursive: true });
    const record = { ts: nowSec(), action, name, detail };
    appendFileSync(auditLogPath(stateDir), `${JSON.stringify(record)}\n`);
}

export function formatAge(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    if (s < 60) {
        return `${s}s`;
    }
    if (s < 3600) {
        return `${Math.floor(s / 60)}m`;
    }
    if (s < 86400) {
        return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
    }
    return `${Math.floor(s / 86400)}d${String(Math.floor((s % 86400) / 3600)).padStart(2, "0")}h`;
}

export function printTable(headers, rows) {
    if (rows.length === 0) {
        console.log("(empty)");
        return;
    }
    const widths = headers.map((header, index) => Math.max(header.length, ...rows.map(row => String(row[index] ?? "").length)));
    console.log(headers.map((header, index) => header.padEnd(widths[index])).join("  "));
    console.log(widths.map(width => "-".repeat(width)).join("  "));
    for (const row of rows) {
        console.log(row.map((cell, index) => String(cell ?? "").padEnd(widths[index])).join("  "));
    }
}

export function statusOf(sandbox) {
    if (!containerExists(sandbox.container)) {
        return "orphan";
    }
    if (!containerRunning(sandbox.container)) {
        return "hibernated";
    }
    return "running";
}

function takenPorts(stateDir) {
    const ports = loadSandboxes(stateDir).map(sb => sb.hostPort).filter(Number.isFinite);
    const ci = loadSandboxFromDir(ephemeralCiDir(stateDir), "ci");
    if (ci && Number.isFinite(ci.hostPort)) {
        ports.push(ci.hostPort);
    }
    return ports;
}

function ensureStateDirs(stateDir) {
    mkdirSync(join(stateDir, "sandboxes"), { recursive: true });
    mkdirSync(trashDirFor(stateDir), { recursive: true });
}

function ensureWorkspaceDir(workspace) {
    mkdirSync(workspace, { recursive: true });
    const lock = join(workspace, ".lock");
    if (existsSync(lock)) {
        rmSync(lock, { force: true });
    }
}

function freeDiskGb(path) {
    try {
        const info = statfsSync(path);
        return (Number(info.bavail) * Number(info.bsize)) / 1e9;
    } catch {
        return Number.POSITIVE_INFINITY;
    }
}

function preflight(paths, cfg) {
    const freeGb = freeDiskGb(existsSync(paths.stateDir) ? paths.stateDir : paths.mainRoot);
    if (freeGb < cfg.minFreeGb) {
        throw new SandboxError(
            `Only ${freeGb.toFixed(1)}G free disk, below minFreeGb ${cfg.minFreeGb}G. Destroy unused sandboxes first.`,
        );
    }
    const running = sandboxContainers(true);
    if (running.length >= cfg.maxRunning) {
        const idlest = loadSandboxes(paths.stateDir)
            .sort((a, b) => a.lastUsedAt - b.lastUsedAt)
            .slice(0, 3)
            .map(sb => `${sb.name} (idle ${formatAge(nowSec() - sb.lastUsedAt)})`);
        throw new SandboxError(
            `Sandbox concurrency limit reached (${running.length}/${cfg.maxRunning}).\n`
            + `Running: ${running.join(", ")}\n`
            + `Idlest: ${idlest.join(", ") || "none"}\n`
            + "Stop or destroy an unused sandbox, or raise maxRunning in .local/sandbox/config.json.",
        );
    }
}

function launchContainer(sandbox, cfg) {
    ensureWorkspaceDir(sandbox.workspace);
    startContainer(sandbox, cfg);
}

async function waitAndPrime(sandbox, cfg) {
    sandbox.hostPort = containerPort(sandbox.container);
    const version = await waitReady(apiUrlOf(sandbox));
    sandbox.token = workspaceToken(sandbox.workspace);
    await pluginsStep(sandbox);
    const madeNotebook = await ensureNotebook(apiUrlOf(sandbox), sandbox.token, cfg.notebookName);
    return { version, madeNotebook };
}

function printSummary(sandbox) {
    console.log(`  worktree   ${sandbox.worktree}  [${sandbox.branch}]`);
    console.log(`  workspace  ${sandbox.workspace}`);
    console.log(`  URL        ${apiUrlOf(sandbox)}   access code ${sandbox.accessCode}   token ${sandbox.token}`);
    console.log(`  binding    ${sandboxMetaPath(sandbox.dir)}`);
}

export async function createSandbox(ctx, opts = {}) {
    const target = findRegisteredWorktree(ctx, opts.worktree ?? ctx.current.path);
    if (isPrimaryWorktree(ctx, target.path)) {
        throw new SandboxError(
            `Refusing to create a sandbox for the primary worktree ${target.path}.\n`
            + "Its .local/siyuan.json (or defaults) targets your daily SiYuan workspace. Create a linked feature worktree instead.",
        );
    }
    const name = sanitizeName(opts.name ?? basename(target.path));
    if (name === "ci") {
        throw new SandboxError("Sandbox name 'ci' is reserved for ephemeral CI sandboxes");
    }
    const stateDir = stateDirFor(ctx.mainRoot);
    const cfg = readStateConfig(stateDir);
    ensureStateDirs(stateDir);
    const paths = { stateDir, mainRoot: ctx.mainRoot };
    const existing = loadSandboxFromDir(sandboxDirFor(stateDir, name), name);

    if (existing) {
        if (existing.worktree !== target.path) {
            throw new SandboxError(
                `Sandbox '${name}' is already bound to ${existing.worktree}. Choose another name or destroy it first.`,
            );
        }
        if (!containerExists(existing.container)) {
            throw new SandboxError(
                `Sandbox directory exists (${existing.dir}) but container ${existing.container} is gone.\n`
                + `Run 'pnpm sandbox gc' for orphan cleanup or 'pnpm sandbox destroy ${name} --force' first.`,
            );
        }
        if (!containerRunning(existing.container)) {
            docker(["start", existing.container]);
        }
        existing.hostPort = containerPort(existing.container);
        existing.branch = branchOf(target.path);
        const { version } = await waitAndPrime(existing, cfg);
        touchSandbox(existing);
        audit(stateDir, "create-existing", name, `port=${existing.hostPort}`);
        console.log(`Sandbox '${name}' already exists - ensured running and refreshed binding (SiYuan ${version})`);
        printSummary(existing);
        return existing;
    }

    preflight(paths, cfg);
    const image = opts.image ?? cfg.image;
    const digest = imageDigest(image);
    if (!digest) {
        throw new SandboxError(`Local image '${image}' is not available. Pull it first: docker pull ${image}`);
    }
    const hostPort = await allocatePort({
        range: cfg.portRange,
        taken: takenPorts(stateDir),
        reserved: RESERVED_PORTS,
    });
    const now = nowSec();
    const sandbox = {
        name,
        worktree: target.path,
        branch: branchOf(target.path),
        container: containerNameFor(ctx.repoId, name),
        workspace: join(sandboxDirFor(stateDir, name), "SiYuan"),
        hostPort,
        token: "",
        accessCode: randomBytes(6).toString("hex"),
        createdAt: now,
        lastUsedAt: now,
        maxTtlAt: now + Math.floor((opts.max ?? cfg.maxTtlDays) * 86400),
        image,
        imageDigest: digest,
        pinned: false,
        idleTtlMinutes: opts.ttl ?? null,
        dir: sandboxDirFor(stateDir, name),
    };

    console.log(`Starting ${sandbox.container} ...`);
    saveSandbox(sandbox);
    launchContainer(sandbox, cfg);
    const { version, madeNotebook } = await waitAndPrime(sandbox, cfg);
    saveSandbox(sandbox);
    audit(stateDir, "create", name, `port=${sandbox.hostPort} branch=${sandbox.branch} notebook=${madeNotebook}`);
    console.log(`Sandbox '${name}' is ready (SiYuan ${version}${madeNotebook ? ", notebook created" : ""})`);
    printSummary(sandbox);
    return sandbox;
}

export function listSandboxes(ctx, { json = false } = {}) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const sandboxes = loadSandboxes(stateDir);
    const now = nowSec();
    if (json) {
        const rows = sandboxes.map(sb => ({
            ...(() => {
                const { dir, ...rest } = sb;
                return rest;
            })(),
            path: sb.dir,
            status: statusOf(sb),
        }));
        console.log(JSON.stringify(rows, null, 2));
        return rows;
    }
    const rows = sandboxes.map((sb) => {
        const status = statusOf(sb);
        let idle = now - sb.lastUsedAt;
        if (status === "running") {
            idle = now - effectiveLastUsed(sb).at;
        }
        return [
            sb.name,
            status,
            formatAge(idle),
            formatAge(sb.maxTtlAt - now),
            String(sb.hostPort || "-"),
            sb.pinned ? "yes" : "-",
            sb.branch || "-",
            sb.worktree,
        ];
    });
    printTable(["NAME", "STATE", "IDLE", "MAX TTL LEFT", "PORT", "PIN", "BRANCH", "WORKTREE"], rows);
    return sandboxes;
}

export async function showStatus(ctx, name) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const cfg = readStateConfig(stateDir);
    const sb = getSandbox(stateDir, name);
    const status = statusOf(sb);
    console.log(`name        ${sb.name}`);
    console.log(`state       ${status}`);
    console.log(`worktree    ${sb.worktree}  [${sb.branch}]`);
    console.log(`workspace   ${sb.workspace}`);
    console.log(`kernel      ${status === "running" ? apiUrlOf(sb) : "not running"}`);
    console.log(`URL         ${apiUrlOf(sb)}   access code ${sb.accessCode}`);
    if (status === "running") {
        const version = await reachableVersion(apiUrlOf(sb));
        console.log(`version     ${version ?? "unreachable"}`);
        const used = effectiveLastUsed(sb);
        const ttl = (sb.idleTtlMinutes ?? cfg.idleTtlMinutes) * 60;
        console.log(`idle        ${formatAge(nowSec() - used.at)} (source: ${used.reason}, threshold ${Math.round(ttl / 60)}m)`);
        console.log(`conns       ${requireSsConnections(sb.hostPort)}`);
    }
    console.log(`created     ${new Date(sb.createdAt * 1000).toLocaleString()}`);
    console.log(`max TTL     ${new Date(sb.maxTtlAt * 1000).toLocaleString()} (${formatAge(sb.maxTtlAt - nowSec())} left)`);
    console.log(`pin         ${sb.pinned ? "yes" : "no"}`);
    console.log(`image       ${sb.imageDigest || sb.image}`);
    return sb;
}

async function reachableVersion(api) {
    try {
        const res = await fetch(`${api}/api/system/version`, { signal: AbortSignal.timeout(2000) });
        if (!res.ok) {
            return null;
        }
        const body = await res.json();
        return body?.code === 0 ? String(body.data ?? "") : null;
    } catch {
        return null;
    }
}

function requireSsConnections(port) {
    const r = spawnSync("ss", ["-Htn", "state", "established", "sport", "=", `:${port}`], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.split(/\r?\n/).filter(line => line.trim()).length : 0;
}

function shellValue(value) {
    const s = String(value);
    return /^[\w./:@%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

export function printEnv(sandbox, { githubEnv = false } = {}) {
    const api = apiUrlOf(sandbox);
    const lines = [
        ["SIYUAN_WORKSPACE", sandbox.workspace],
        ["SIYUAN_API_URL", api],
        ["SIYUAN_API_TOKEN", sandbox.token],
    ];
    if (githubEnv && process.env.GITHUB_ENV) {
        appendFileSync(process.env.GITHUB_ENV, lines.map(([key, value]) => `${key}=${value}\n`).join(""));
        console.log("Appended SIYUAN_WORKSPACE / SIYUAN_API_URL / SIYUAN_API_TOKEN to $GITHUB_ENV");
        return;
    }
    for (const [key, value] of lines) {
        console.log(`export ${key}=${shellValue(value)}`);
    }
}

export function envFor(ctx, name) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const sb = getSandbox(stateDir, name);
    printEnv(sb);
    return sb;
}

export async function linkSandbox(ctx, name) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const sb = getSandbox(stateDir, name);
    const wt = sb.worktree;
    const script = join(wt, "scripts", "link.mjs");
    if (!existsSync(script)) {
        throw new SandboxError(`${wt}/scripts/link.mjs does not exist`);
    }
    requireTool("node", "link.mjs runs with Node");
    const status = runInherit("node", [script], { cwd: wt, env: envForSandbox(sb) });
    if (status !== 0) {
        return status;
    }
    sb.token = workspaceToken(sb.workspace);
    await pluginsStep(sb);
    touchSandbox(sb);
    audit(stateDir, "link", name);
    return 0;
}

export function printMainWorktreeHint(ctx) {
    if (!isPrimaryWorktree(ctx, ctx.current.path)) {
        return;
    }
    console.log(
        `Note: ${ctx.current.path} is the primary worktree (daily SiYuan target). `
        + "Use a linked worktree for isolated sandboxes.",
    );
}

export async function testSandbox(ctx, name, passthrough = []) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const sb = getSandbox(stateDir, name);
    const wt = sb.worktree;
    if (!existsSync(join(wt, "package.json"))) {
        throw new SandboxError(`${wt} does not look like the repository root (no package.json)`);
    }
    requireTool("pnpm", "integration tests run with pnpm");
    const status = runInherit("pnpm", ["test:int", ...passthrough], { cwd: wt, env: envForSandbox(sb) });
    if (status !== 0) {
        return status;
    }
    touchSandbox(sb);
    audit(stateDir, "test", name);
    return 0;
}

export function execSandbox(ctx, name, command) {
    if (!command || command.length === 0) {
        throw new SandboxError("Usage: sandbox exec NAME -- <command...>");
    }
    const stateDir = stateDirFor(ctx.mainRoot);
    const sb = getSandbox(stateDir, name);
    const uid = typeof process.getuid === "function" ? `${process.getuid()}:${process.getgid()}` : null;
    const args = ["exec", ...(uid ? ["-u", uid] : []), sb.container, ...command];
    const status = runInherit("docker", args);
    if (status === 0) {
        touchSandbox(sb);
        audit(stateDir, "exec", name);
    }
    return status;
}

export function stopSandbox(ctx, name) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const sb = getSandbox(stateDir, name);
    if (containerExists(sb.container)) {
        docker(["stop", sb.container]);
    }
    saveSandbox(sb);
    audit(stateDir, "stop", name);
    console.log(`Stopped '${name}' (workspace kept; 'pnpm sandbox start ${name}' wakes it)`);
    return sb;
}

export async function startSandbox(ctx, name) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const cfg = readStateConfig(stateDir);
    const sb = getSandbox(stateDir, name);
    if (!containerExists(sb.container)) {
        throw new SandboxError(`Container for '${sb.name}' no longer exists. Run 'pnpm sandbox gc' or destroy it --force.`);
    }
    if (!containerRunning(sb.container)) {
        docker(["start", sb.container]);
    }
    const actual = containerPort(sb.container);
    if (actual !== sb.hostPort) {
        console.log(`Warning: '${sb.name}' host port changed ${sb.hostPort} -> ${actual} (updated metadata)`);
        sb.hostPort = actual;
    }
    const { version } = await waitAndPrime(sb, cfg);
    touchSandbox(sb);
    audit(stateDir, "start", name);
    console.log(`Started '${name}' (SiYuan ${version}) ${apiUrlOf(sb)}`);
    return sb;
}

export function setPinned(ctx, name, value) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const sb = getSandbox(stateDir, name);
    sb.pinned = value;
    saveSandbox(sb);
    audit(stateDir, value ? "pin" : "unpin", name);
    console.log(value
        ? `Pinned '${name}': idle GC will not hibernate it; max TTL only warns.`
        : `Unpinned '${name}'.`);
    return sb;
}

export function renewSandbox(ctx, name, maxDays) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const sb = getSandbox(stateDir, name);
    if (maxDays != null) {
        sb.maxTtlAt = nowSec() + Math.floor(maxDays * 86400);
    }
    touchSandbox(sb);
    audit(stateDir, "renew", name, `max_ttl_at=${sb.maxTtlAt}`);
    console.log(`Renewed '${sb.name}': max TTL -> ${new Date(sb.maxTtlAt * 1000).toLocaleString()}`);
    return sb;
}

function moveDir(source, destination) {
    try {
        renameSync(source, destination);
    } catch (e) {
        if (e.code === "EXDEV") {
            cpSync(source, destination, { recursive: true });
            rmSync(source, { recursive: true, force: true });
            return;
        }
        throw e;
    }
}

export function destroyOne(stateDir, sb, { toTrash = true } = {}) {
    if (containerExists(sb.container)) {
        if (containerRunning(sb.container)) {
            docker(["stop", sb.container], { check: false });
        }
        docker(["rm", "-f", sb.container], { check: false });
    }
    if (existsSync(sb.dir)) {
        if (toTrash) {
            const trash = trashDirFor(stateDir);
            mkdirSync(trash, { recursive: true });
            const dest = join(trash, `${sb.name}-${nowSec()}`);
            moveDir(sb.dir, dest);
        } else {
            rmSync(sb.dir, { recursive: true, force: true });
        }
    }
    audit(stateDir, "destroy", sb.name, `trash=${toTrash}`);
}

export function destroySandboxes(ctx, opts) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const cfg = readStateConfig(stateDir);
    const sandboxes = loadSandboxes(stateDir);
    if (opts.all || opts.allIdle) {
        if (opts.name) {
            throw new SandboxError("--all / --all-idle cannot be combined with a sandbox name");
        }
        const now = nowSec();
        let targets;
        let skipped;
        if (opts.all) {
            targets = sandboxes.filter(sb => !sb.pinned);
            skipped = sandboxes.filter(sb => sb.pinned).map(sb => sb.name);
        } else {
            targets = sandboxes.filter(sb => !sb.pinned && (now - sb.lastUsedAt) > (sb.idleTtlMinutes ?? cfg.idleTtlMinutes) * 60);
            skipped = sandboxes.filter(sb => !targets.includes(sb)).map(sb => sb.name);
        }
        if (targets.length === 0) {
            console.log(`No sandboxes to destroy (skipped: ${skipped.join(", ") || "none"})`);
            return [];
        }
        console.log(`Destroying ${targets.length}: ${targets.map(sb => sb.name).join(", ")}`);
        if (skipped.length > 0) {
            console.log(`Skipped (pinned or not idle): ${skipped.join(", ")}`);
        }
        for (const sb of targets) {
            destroyOne(stateDir, sb);
            console.log(`  destroyed ${sb.name}`);
        }
        return targets;
    }
    if (!opts.name) {
        throw new SandboxError("Usage: sandbox destroy NAME [--force] | --all | --all-idle");
    }
    const sb = getSandbox(stateDir, opts.name);
    if (sb.pinned && !opts.force) {
        throw new SandboxError(`'${sb.name}' is pinned; pass --force to destroy it explicitly.`);
    }
    destroyOne(stateDir, sb);
    console.log(`Destroyed '${sb.name}' (directory moved to trash, auto-cleaned after ${cfg.trashTtlDays} day(s))`);
    return [sb];
}

/**
 * Pure GC decision helper (unit-tested): determines the next action for one sandbox.
 * Status is one of orphan | hibernated | running.
 */
export function gcDecision({
    status,
    pinned,
    now,
    maxTtlAt,
    lastUsedAt,
    idleTtlMinutes,
}) {
    if (status === "orphan") {
        return "orphan";
    }
    if (now > maxTtlAt) {
        return pinned ? "warn-pinned-max" : "destroy";
    }
    if (status === "running" && (now - lastUsedAt) > idleTtlMinutes * 60) {
        return pinned ? "keep-pinned" : "hibernate";
    }
    return null;
}

export function gcSandboxes(ctx, { dryRun = false } = {}) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const cfg = readStateConfig(stateDir);
    ensureStateDirs(stateDir);
    const now = nowSec();
    const actions = [];
    const live = [];

    for (const sb of loadSandboxes(stateDir)) {
        const status = statusOf(sb);
        if (status === "orphan") {
            if (dryRun) {
                actions.push(`[dry] orphan directory ${sb.name} -> trash (container missing)`);
            } else {
                const trash = trashDirFor(stateDir);
                mkdirSync(trash, { recursive: true });
                const dest = join(trash, `${sb.name}-${now}`);
                moveDir(sb.dir, dest);
                audit(stateDir, "gc-orphan", sb.name, `-> ${dest}`);
                actions.push(`orphan directory ${sb.name} -> trash/${basename(dest)} (container missing)`);
            }
            continue;
        }
        live.push({ sb, status });
    }

    const knownContainers = new Set(loadSandboxes(stateDir).map(sb => sb.container));
    const ciMeta = loadSandboxFromDir(ephemeralCiDir(stateDir), "ci");
    if (ciMeta) {
        knownContainers.add(ciMeta.container);
    }
    for (const container of sandboxContainers(false)) {
        if (!knownContainers.has(container)) {
            actions.push(`Warning: container ${container} has sandbox labels but no metadata directory - inspect and remove manually`);
        }
    }

    for (const { sb, status } of live) {
        const used = status === "running" ? effectiveLastUsed(sb).at : sb.lastUsedAt;
        const decision = gcDecision({
            status,
            pinned: sb.pinned,
            now,
            maxTtlAt: sb.maxTtlAt,
            lastUsedAt: used,
            idleTtlMinutes: sb.idleTtlMinutes ?? cfg.idleTtlMinutes,
        });
        if (decision === "warn-pinned-max") {
            actions.push(`Warning: ${sb.name} exceeded max TTL but is pinned; not destroyed`);
        } else if (decision === "destroy") {
            if (dryRun) {
                actions.push(`[dry] ${sb.name} exceeded max TTL -> destroy`);
            } else {
                destroyOne(stateDir, sb);
                audit(stateDir, "gc-max-ttl", sb.name);
                actions.push(`${sb.name} exceeded max TTL -> destroyed`);
            }
        } else if (decision === "hibernate") {
            const why = effectiveLastUsed(sb).reason;
            if (dryRun) {
                actions.push(`[dry] ${sb.name} idle ${formatAge(now - used)} (${why}) -> hibernate`);
            } else {
                docker(["stop", sb.container], { check: false });
                audit(stateDir, "gc-hibernate", sb.name, `idle=${now - used}s via ${why}`);
                actions.push(`${sb.name} idle ${formatAge(now - used)} (${why}) -> hibernated`);
            }
        } else if (decision === "keep-pinned") {
            actions.push(`${sb.name} idle ${formatAge(now - used)} but pinned; kept`);
        }
    }

    const trash = trashDirFor(stateDir);
    if (existsSync(trash)) {
        for (const name of readdirSync(trash).sort()) {
            const dir = join(trash, name);
            if (!statSync(dir).isDirectory()) {
                continue;
            }
            const age = now - Math.floor(statSync(dir).mtimeMs / 1000);
            if (age > cfg.trashTtlDays * 86400) {
                if (dryRun) {
                    actions.push(`[dry] trash/${name} expired -> delete`);
                } else {
                    rmSync(dir, { recursive: true, force: true });
                    audit(stateDir, "gc-trash", name);
                    actions.push(`trash/${name} expired -> deleted`);
                }
            }
        }
    }

    if (actions.length === 0) {
        console.log("Nothing to collect.");
    } else {
        for (const line of actions) {
            console.log(line);
        }
        if (dryRun) {
            console.log("(dry-run: no changes made)");
        }
    }
    return actions;
}

export async function doctor(ctx) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const cfg = readStateConfig(stateDir);
    const problems = [];
    const line = (label, value, ok = true) => {
        console.log(`${ok ? "✓" : "✗"} ${label.padEnd(22)} ${value}`);
        if (!ok) {
            problems.push(label);
        }
    };

    console.log(`repo root              ${ctx.mainRoot}`);
    console.log(`state directory        ${stateDir}`);
    console.log("");

    const dockerPath = findOnPath("docker");
    const hasDocker = Boolean(dockerPath);
    line("docker", dockerPath || "missing", hasDocker);
    const freeGb = freeDiskGb(ctx.mainRoot);
    line("free disk", `${freeGb.toFixed(1)}G (min ${cfg.minFreeGb}G)`, freeGb >= cfg.minFreeGb);
    const running = hasDocker ? sandboxContainers(true) : [];
    line("running sandboxes", `${running.length}/${cfg.maxRunning} ${running.join(" ") || ""}`, !hasDocker || running.length <= cfg.maxRunning);
    line("ss (connection probe)", findOnPath("ss") ? "available" : "missing (idle detection loses one signal)", Boolean(findOnPath("ss")));

    const sandboxes = loadSandboxes(stateDir);
    if (hasDocker) {
        const digests = new Set(sandboxes.map(sb => sb.imageDigest).filter(Boolean));
        if (digests.size > 1) {
            line("image consistency", `sandboxes differ: ${[...digests].sort().join(", ")}`, false);
        } else if (digests.size === 1) {
            const first = sandboxes.find(sb => sb.imageDigest);
            const currentDigest = imageDigest(first.image);
            const same = currentDigest === first.imageDigest;
            line("image consistency", `${same ? "consistent" : "sandbox older than latest image"} ${[...digests][0]}`, same);
        } else {
            line("image consistency", "no sandboxes yet");
        }
    } else {
        line("image consistency", "skipped (docker missing)", true);
    }

    const registeredWorktrees = new Set(ctx.worktrees.map(wt => canonicalPath(wt.path)));
    for (const sb of sandboxes) {
        if (!registeredWorktrees.has(canonicalPath(sb.worktree))) {
            line(`missing worktree ${sb.name}`, `${sb.worktree} is not a registered git worktree`, false);
        }
        if (hasDocker && containerRunning(sb.container)) {
            const actual = containerPort(sb.container);
            if (actual !== sb.hostPort) {
                line(`port drift ${sb.name}`, `metadata ${sb.hostPort}, actual ${actual}`, false);
            }
        }
    }

    const seen = new Map();
    for (const wt of ctx.worktrees) {
        const binding = findSandboxBinding(stateDir, wt.path);
        const manual = readManualTarget(wt.path);
        if (manual.error) {
            line("config error", `${wt.path}: ${manual.error}`, false);
        }
        const ws = binding?.workspace ?? (typeof manual.data?.siyuanWorkspace === "string" ? manual.data.siyuanWorkspace : null);
        if (ws) {
            const list = seen.get(ws) ?? [];
            list.push(wt.path);
            seen.set(ws, list);
        }
    }
    const shared = [...seen.entries()].filter(([, list]) => list.length > 1);
    if (shared.length > 0) {
        for (const [ws, list] of shared) {
            line("workspace overlap", `${list.join(", ")} share ${ws}`, false);
        }
    } else {
        line("workspace isolation", `${seen.size} worktree(s), no shared workspace`, true);
    }

    for (const sb of sandboxes) {
        const names = discoverPluginNames(sb.workspace);
        if (names.length === 0) {
            continue;
        }
        const off = disabledPlugins(sb.workspace);
        if (off.length > 0) {
            line(`plugins disabled ${sb.name}`, `${off.join(", ")} - run 'pnpm sandbox start ${sb.name}' or link`, false);
        }
    }

    const timerState = autoTimerState();
    console.log(`ℹ auto-gc timer          ${timerState}`);

    console.log("");
    if (problems.length > 0) {
        console.log(`${problems.length} issue(s) need attention: ${problems.join(", ")}`);
        return 1;
    }
    console.log("All checks passed.");
    return 0;
}

function autoUnitPaths() {
    const base = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user");
    return {
        service: join(base, "quipulo-sandbox-gc.service"),
        timer: join(base, "quipulo-sandbox-gc.timer"),
    };
}

function autoTimerState() {
    if (process.platform !== "linux") {
        return "unavailable outside Linux";
    }
    const r = spawnSync("systemctl", ["--user", "is-active", "quipulo-sandbox-gc.timer"], { encoding: "utf8" });
    return (r.stdout || "").trim() || "not installed";
}

export function autoSandboxes(ctx, action) {
    const { service, timer } = autoUnitPaths();
    if (action === "status") {
        console.log(`service ${service}: ${existsSync(service) ? "present" : "missing"}`);
        console.log(`timer   ${timer}: ${existsSync(timer) ? "present" : "missing"}`);
        console.log(`state   ${autoTimerState()}`);
        return 0;
    }
    if (action === "install") {
        requireTool("systemctl", "auto-gc uses a systemd user timer");
        const cfg = readStateConfig(stateDirFor(ctx.mainRoot));
        const cliPath = join(ctx.mainRoot, "scripts", "sandbox", "cli.mjs");
        if (!existsSync(cliPath)) {
            throw new SandboxError(`Cannot install timer: ${cliPath} does not exist in the primary worktree`);
        }
        mkdirSync(dirname(service), { recursive: true });
        writeFileSync(service,
            "[Unit]\nDescription=Quipulo sandbox idle GC (one pass)\n\n"
            + "[Service]\nType=oneshot\n"
            + `WorkingDirectory=${ctx.mainRoot}\n`
            + `ExecStart=${JSON.stringify(process.execPath)} ${JSON.stringify(cliPath)} gc\n`);
        writeFileSync(timer,
            "[Unit]\nDescription=Quipulo sandbox idle GC timer\n\n"
            + "[Timer]\n"
            + `OnBootSec=${cfg.heartbeatMinutes}min\n`
            + `OnUnitActiveSec=${cfg.heartbeatMinutes}min\n\n`
            + "[Install]\nWantedBy=timers.target\n");
        systemctl(["daemon-reload"]);
        systemctl(["enable", "--now", "quipulo-sandbox-gc.timer"]);
        audit(stateDirFor(ctx.mainRoot), "auto-install");
        console.log(`Installed and started quipulo-sandbox-gc.timer (runs 'pnpm sandbox gc' every ${cfg.heartbeatMinutes} minutes)`);
        return 0;
    }
    systemctl(["disable", "--now", "quipulo-sandbox-gc.timer"], { check: false });
    for (const file of [service, timer]) {
        if (existsSync(file)) {
            rmSync(file, { force: true });
        }
    }
    systemctl(["daemon-reload"], { check: false });
    audit(stateDirFor(ctx.mainRoot), "auto-uninstall");
    console.log("Removed quipulo-sandbox-gc.timer");
    return 0;
}

function systemctl(args, { check = true } = {}) {
    const r = spawnSync("systemctl", ["--user", ...args], { encoding: "utf8" });
    if (check && r.status !== 0) {
        throw new SandboxError(`systemctl --user ${args.join(" ")} failed: ${(r.stderr || r.stdout || "").trim()}`);
    }
}

/* ── Target administration ───────────────────────────────────────────── */

export async function setTarget(ctx, patch) {
    const stateDir = stateDirFor(ctx.mainRoot);
    if (patch.workspace === undefined && patch.api === undefined && patch.token === undefined) {
        throw new SandboxError("Usage: pnpm sandbox target set --workspace PATH [--api URL] [--token TOKEN]");
    }
    const merged = writeManualTarget(ctx.current.path, patch, { baseDir: ctx.current.path });
    const file = manualTargetPath(ctx.current.path);
    console.log(`Saved ${file} (mode 0600)`);
    const binding = findSandboxBinding(stateDir, ctx.current.path);
    if (binding) {
        console.log(`Note: sandbox binding '${binding.name}' currently overrides this manual target; it applies again after destroy/GC.`);
    }
    if (typeof merged.siyuanApi === "string" && merged.siyuanApi) {
        const api = normalizeApiUrl(merged.siyuanApi);
        const version = await reachable(api, 1_500);
        if (version) {
            console.log(`API reachable: ${api} (SiYuan ${version})`);
        } else {
            console.warn(`Warning: ${api} is not reachable right now; target saved anyway.`);
        }
    }
    return merged;
}

export function showTarget(ctx, { json = false } = {}) {
    const target = resolveSiyuanTargetForWorktree({ worktree: ctx.current.path });
    const view = {
        worktree: target.worktree,
        mainRoot: target.mainRoot,
        isPrimary: target.isPrimary,
        workspace: target.workspace,
        workspaceSource: target.workspaceSource,
        api: target.api,
        apiSource: target.apiSource,
        tokenConfigured: Boolean(target.token),
        tokenSource: target.tokenSource,
        bindingName: target.bindingName,
        manualTargetPath: manualTargetPath(ctx.current.path),
        configError: target.configError,
        missingReason: target.missingReason,
    };
    if (json) {
        console.log(JSON.stringify(view, null, 2));
        return view;
    }
    console.log(`worktree       ${view.worktree}`);
    console.log(`workspace      ${view.workspace ?? "(none)"}  [${view.workspaceSource}]`);
    console.log(`api            ${view.api ?? "(none)"}  [${view.apiSource}]`);
    console.log(`token          ${view.tokenConfigured ? "configured" : "not set"}  [${view.tokenSource}]`);
    console.log(`binding        ${view.bindingName ?? "(none)"}`);
    console.log(`manual target  ${existsSync(view.manualTargetPath) ? view.manualTargetPath : "(absent)"}`);
    if (view.configError) {
        console.log(`config error   ${view.configError}`);
    }
    if (view.missingReason) {
        console.log(`missing        ${view.missingReason}`);
    }
    return view;
}

export function clearTarget(ctx) {
    const file = manualTargetPath(ctx.current.path);
    const existed = clearManualTarget(ctx.current.path);
    console.log(existed ? `Cleared ${file}` : `No manual target at ${file}`);
    const binding = findSandboxBinding(stateDirFor(ctx.mainRoot), ctx.current.path);
    if (binding) {
        console.log(`Note: sandbox binding '${binding.name}' remains active.`);
    }
    return existed;
}

/* ── CI ephemeral sandbox ─────────────────────────────────────────────── */

function ciWorkspace(stateDir) {
    return join(ephemeralCiDir(stateDir), "SiYuan");
}

function ciContainer(ctx) {
    return `quipulo-sbx-${ctx.repoId}-ci`;
}

export async function ciUp(ctx) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const cfg = readStateConfig(stateDir);
    const dir = ephemeralCiDir(stateDir);
    const workspace = ciWorkspace(stateDir);
    const container = ciContainer(ctx);
    ensureStateDirs(stateDir);
    mkdirSync(dir, { recursive: true });

    let sb = loadSandboxFromDir(dir, "ci");
    const hasContainer = containerExists(container);
    if (sb && !hasContainer) {
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        sb = null;
    }
    if (!sb && hasContainer) {
        const existingWorkspace = workspace;
        if (!existsSync(existingWorkspace)) {
            throw new SandboxError(`Container ${container} exists but workspace ${existingWorkspace} is missing; remove the container and retry.`);
        }
        const now = nowSec();
        sb = {
            name: "ci",
            worktree: ctx.current.path,
            branch: branchOf(ctx.current.path),
            container,
            workspace: existingWorkspace,
            hostPort: containerPort(container),
            token: "",
            accessCode: "",
            createdAt: now,
            lastUsedAt: now,
            maxTtlAt: now + 86400,
            image: cfg.image,
            imageDigest: "",
            pinned: true,
            idleTtlMinutes: null,
            dir,
        };
    }

    if (sb) {
        if (!containerRunning(container)) {
            docker(["start", container]);
        }
        sb.branch = branchOf(ctx.current.path);
        sb.worktree = ctx.current.path;
        sb.imageDigest ||= imageDigest(cfg.image);
        const { version } = await waitAndPrime(sb, cfg);
        saveSandbox(sb);
        touchSandbox(sb);
        audit(stateDir, "ci-up-existing", "ci", `port=${sb.hostPort}`);
        console.log(`CI sandbox ready (SiYuan ${version}) at ${apiUrlOf(sb)}`);
        return sb;
    }

    const image = cfg.image;
    // docker run pulls the image automatically in CI; unlike local create we don't require a pre-pulled local digest.
    const hostPort = await allocatePort({
        range: cfg.portRange,
        taken: takenPorts(stateDir),
        reserved: RESERVED_PORTS,
    });
    const now = nowSec();
    sb = {
        name: "ci",
        worktree: ctx.current.path,
        branch: branchOf(ctx.current.path),
        container,
        workspace,
        hostPort,
        token: "",
        accessCode: randomBytes(6).toString("hex"),
        createdAt: now,
        lastUsedAt: now,
        maxTtlAt: now + 86400,
        image,
        imageDigest: imageDigest(image),
        pinned: true,
        idleTtlMinutes: null,
        dir,
    };
    console.log(`Starting ${container} ...`);
    saveSandbox(sb);
    launchContainer(sb, cfg);
    const { version, madeNotebook } = await waitAndPrime(sb, cfg);
    sb.imageDigest ||= imageDigest(image) || image;
    saveSandbox(sb);
    audit(stateDir, "ci-up", "ci", `port=${sb.hostPort} notebook=${madeNotebook}`);
    console.log(`CI sandbox ready (SiYuan ${version}${madeNotebook ? ", notebook created" : ""}) at ${apiUrlOf(sb)}`);
    return sb;
}

export function ciEnv(ctx) {
    const dir = ephemeralCiDir(stateDirFor(ctx.mainRoot));
    const sb = loadSandboxFromDir(dir, "ci");
    if (!sb) {
        throw new SandboxError("CI sandbox metadata not found - run 'pnpm sandbox ci up' first");
    }
    printEnv(sb, { githubEnv: true });
    return sb;
}

export function ciDown(ctx) {
    const stateDir = stateDirFor(ctx.mainRoot);
    const container = ciContainer(ctx);
    const dir = ephemeralCiDir(stateDir);
    if (findOnPath("docker") && containerExists(container)) {
        docker(["rm", "-f", container], { check: false });
    }
    rmSync(dir, { recursive: true, force: true });
    audit(stateDir, "ci-down", "ci");
    console.log("CI sandbox removed");
    return 0;
}
