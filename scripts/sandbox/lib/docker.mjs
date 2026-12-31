import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import process from "node:process";
import { SandboxError } from "./errors.mjs";

export const SANDBOX_LABEL = "quipulo.sandbox=1";
export const CONTAINER_PORT = 6806;
export const MOUNT_TARGET = "/siyuan/workspace";

export function findOnPath(command) {
    const dirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
    for (const dir of dirs) {
        const candidate = join(dir, command);
        if (existsSync(candidate)) {
            return candidate;
        }
    }
    return "";
}

export function requireTool(command, why) {
    if (!findOnPath(command)) {
        throw new SandboxError(
            `Cannot find '${command}' on PATH (${why}).\nCurrent PATH=${process.env.PATH ?? ""}`,
        );
    }
}

export function run(cmd, args, { cwd, env, check = true } = {}) {
    const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8" });
    if (r.error && check) {
        throw new SandboxError(`Command failed to start: ${cmd} ${args.join(" ")} (${r.error.message})`);
    }
    if (check && r.status !== 0) {
        const detail = `${r.stderr || ""}\n${r.stdout || ""}`.trim().slice(-1200);
        throw new SandboxError(`Command failed (exit ${r.status}): ${cmd} ${args.join(" ")}\n${detail}`);
    }
    return r;
}

export function runInherit(cmd, args, { cwd, env } = {}) {
    const r = spawnSync(cmd, args, { cwd, env, stdio: "inherit" });
    if (r.error) {
        throw new SandboxError(`Command failed to start: ${cmd} ${args.join(" ")} (${r.error.message})`);
    }
    return r.status ?? 1;
}

export function docker(args, opts = {}) {
    requireTool("docker", "container sandboxes need Docker");
    return run("docker", args, opts);
}

export function dockerAllowFail(args) {
    requireTool("docker", "container sandboxes need Docker");
    return run("docker", args, { check: false });
}

export function containerRunning(name) {
    const r = dockerAllowFail(["inspect", "-f", "{{.State.Running}}", name]);
    return r.status === 0 && r.stdout.trim() === "true";
}

export function containerExists(name) {
    return dockerAllowFail(["inspect", "-f", "{{.Id}}", name]).status === 0;
}

export function sandboxContainers(runningOnly = false) {
    const args = runningOnly
        ? ["ps", "--filter", `label=${SANDBOX_LABEL}`, "--format", "{{.Names}}"]
        : ["ps", "-a", "--filter", `label=${SANDBOX_LABEL}`, "--format", "{{.Names}}"];
    const r = dockerAllowFail(args);
    if (r.status !== 0) {
        return [];
    }
    return r.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

export function containerPort(name) {
    const r = dockerAllowFail(["port", name, `${CONTAINER_PORT}/tcp`]);
    if (r.status !== 0) {
        throw new SandboxError(`Cannot read host port of container ${name}: ${(r.stderr || r.stdout).trim()}`);
    }
    const first = r.stdout.split(/\r?\n/).find(line => line.trim()) ?? "";
    const match = first.trim().match(/:(\d+)$/);
    if (!match) {
        throw new SandboxError(`Unexpected docker port output for ${name}: ${JSON.stringify(r.stdout)}`);
    }
    return Number(match[1]);
}

export function imageDigest(image) {
    const repo = dockerAllowFail(["image", "inspect", image, "-f", "{{index .RepoDigests 0}}"]);
    if (repo.status === 0 && repo.stdout.trim()) {
        return repo.stdout.trim();
    }
    const id = dockerAllowFail(["image", "inspect", image, "-f", "{{.Id}}"]);
    return id.status === 0 ? id.stdout.trim() : "";
}

export function dockerLogs(container) {
    const r = dockerAllowFail(["logs", "--timestamps", "--tail", "600", container]);
    return `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
}

export function containerUserEnv(uid = typeof process.getuid === "function" ? process.getuid() : null, gid = typeof process.getgid === "function" ? process.getgid() : null) {
    if (typeof uid !== "number" || typeof gid !== "number") {
        return [];
    }
    return ["-e", `PUID=${uid}`, "-e", `PGID=${gid}`];
}

export function startContainer(sandbox, cfg) {
    const ws = sandbox.workspace;
    // Run the kernel as the host user so workspace files are readable/removable by the caller.
    // The image defaults PUID/PGID to 1000, which breaks GitHub Actions runners (uid 1001).
    const userEnv = containerUserEnv();
    const labels = [
        "--label", SANDBOX_LABEL,
        "--label", `quipulo.sandbox.name=${sandbox.name}`,
        "--label", `quipulo.sandbox.worktree=${sandbox.worktree}`,
        "--label", `quipulo.sandbox.branch=${sandbox.branch}`,
        "--label", `quipulo.sandbox.workspace=${ws}`,
        "--label", `quipulo.sandbox.created=${sandbox.createdAt}`,
    ];
    docker([
        "run", "-d",
        "--name", sandbox.container,
        "--restart", "no",
        "--memory", String(cfg.memLimit),
        "--cpus", String(cfg.cpus),
        "-p", `127.0.0.1:${sandbox.hostPort}:${CONTAINER_PORT}`,
        "-v", `${ws}:${MOUNT_TARGET}`,
        ...userEnv,
        ...labels,
        sandbox.image,
        "serve", `--workspace=${MOUNT_TARGET}`,
        `--accessAuthCode=${sandbox.accessCode}`,
        "--lang=zh-CN",
    ]);
}
