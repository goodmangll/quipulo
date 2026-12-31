import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { SandboxError } from "./errors.mjs";

export const DEFAULT_CONFIG = Object.freeze({
    image: "b3log/siyuan:latest",
    memLimit: "1500m",
    cpus: "2",
    idleTtlMinutes: 120,
    maxTtlDays: 7,
    maxRunning: 6,
    minFreeGb: 2,
    notebookName: "sandbox",
    trashTtlDays: 1,
    heartbeatMinutes: 5,
    portRange: [6901, 6999],
});

export const RESERVED_PORTS = Object.freeze([6807]);

export function stateDirFor(mainRoot) {
    return join(mainRoot, ".local", "sandbox");
}

export function stateConfigPath(stateDir) {
    return join(stateDir, "config.json");
}

export function sandboxDirFor(stateDir, name) {
    return join(stateDir, "sandboxes", name);
}

export function trashDirFor(stateDir) {
    return join(stateDir, "trash");
}

export function auditLogPath(stateDir) {
    return join(stateDir, "audit.log");
}

export function ephemeralCiDir(stateDir) {
    return join(stateDir, "ephemeral", "ci");
}

export function readStateConfig(stateDir) {
    const file = stateConfigPath(stateDir);
    if (!existsSync(file)) {
        return { ...DEFAULT_CONFIG, portRange: [...DEFAULT_CONFIG.portRange] };
    }
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
        throw new SandboxError(`Cannot read sandbox config ${file}: ${e.message}`);
    }
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new SandboxError(`Sandbox config ${file} must be a JSON object`);
    }
    const cfg = { ...DEFAULT_CONFIG, ...parsed };
    if (!Array.isArray(cfg.portRange) || cfg.portRange.length !== 2 || !cfg.portRange.every(n => Number.isInteger(n))) {
        throw new SandboxError(`Sandbox config ${file}: portRange must be [start, end]`);
    }
    if (cfg.portRange[0] > cfg.portRange[1]) {
        throw new SandboxError(`Sandbox config ${file}: portRange start is greater than end`);
    }
    return cfg;
}

export function envForSandbox(sandbox) {
    return {
        ...process.env,
        SIYUAN_WORKSPACE: sandbox.workspace,
        SIYUAN_API_URL: `http://127.0.0.1:${sandbox.hostPort}`,
        SIYUAN_API_TOKEN: sandbox.token,
    };
}
