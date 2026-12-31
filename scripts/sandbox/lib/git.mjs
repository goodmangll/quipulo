import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import process from "node:process";
import { SandboxError } from "./errors.mjs";

export function runGit(cwd, args) {
    return spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

export function parseWorktreeList(output) {
    const entries = [];
    let current = null;
    for (const line of output.split(/\r?\n/)) {
        if (line.trim() === "") {
            if (current != null) {
                entries.push(current);
                current = null;
            }
            continue;
        }
        if (line.startsWith("worktree ")) {
            if (current != null) {
                entries.push(current);
            }
            current = { path: line.slice("worktree ".length), branch: "detached", head: "" };
            continue;
        }
        if (current == null) {
            continue;
        }
        if (line.startsWith("HEAD ")) {
            current.head = line.slice("HEAD ".length);
        } else if (line.startsWith("branch ")) {
            current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
        } else if (line === "detached") {
            current.branch = "detached";
        } else if (line === "bare") {
            current.branch = "bare";
        }
    }
    if (current != null) {
        entries.push(current);
    }
    return entries;
}

export function listWorktrees(cwd) {
    const r = runGit(cwd, ["worktree", "list", "--porcelain"]);
    if (r.error || r.status !== 0) {
        const reason = r.error?.message ?? (r.stderr || r.stdout || "git worktree list failed").trim();
        throw new SandboxError(`Cannot read git worktrees from ${cwd}: ${reason}`);
    }
    const entries = parseWorktreeList(r.stdout);
    if (entries.length === 0) {
        throw new SandboxError(`No git worktrees reported for ${cwd}`);
    }
    return entries;
}

export function canonicalPath(path) {
    try {
        return realpathSync(path);
    } catch {
        return resolve(path);
    }
}

export function repoIdFor(mainRoot) {
    return createHash("sha1").update(canonicalPath(mainRoot)).digest("hex").slice(0, 8);
}

export function resolveRepoContext(cwd = process.cwd()) {
    const top = runGit(cwd, ["rev-parse", "--show-toplevel"]);
    if (top.error || top.status !== 0) {
        const reason = top.error?.message ?? (top.stderr || top.stdout || "not a git worktree").trim();
        throw new SandboxError(`Not inside a git worktree: ${reason}`);
    }
    const currentRoot = canonicalPath(top.stdout.trim());
    const worktrees = listWorktrees(currentRoot).map(entry => ({
        ...entry,
        path: canonicalPath(entry.path),
        name: basename(entry.path),
    }));
    const main = worktrees[0];
    const current = worktrees.find(entry => entry.path === currentRoot) ?? worktrees[0];
    return {
        mainRoot: main.path,
        current,
        worktrees,
        repoId: repoIdFor(main.path),
        isPrimary: current.path === main.path,
    };
}

export function findRegisteredWorktree(ctx, targetPath) {
    const wanted = canonicalPath(resolve(targetPath));
    const found = ctx.worktrees.find(entry => entry.path === wanted);
    if (!found) {
        throw new SandboxError(`${wanted} is not a registered git worktree of ${ctx.mainRoot}`);
    }
    return found;
}

export function isPrimaryWorktree(ctx, worktreePath) {
    return canonicalPath(worktreePath) === canonicalPath(ctx.mainRoot);
}

export function branchOf(worktreePath) {
    const r = runGit(worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"]);
    return r.status === 0 ? r.stdout.trim() : "";
}

export function sanitizeName(name) {
    const shape = String(name).toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^[-.\s]+|[-.\s]+$/g, "");
    if (!shape) {
        throw new SandboxError(`Sandbox name ${JSON.stringify(name)} is empty after sanitization`);
    }
    return shape;
}
