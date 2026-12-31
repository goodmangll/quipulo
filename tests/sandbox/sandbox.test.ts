import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
    allocatePort,
    bazaarTrust,
    clearManualTarget,
    containerNameFor,
    containerUserEnv,
    DEFAULT_CONFIG,
    disabledPlugins,
    discoverPluginNames,
    enabledPlugins,
    ephemeralCiDir,
    findSandboxBinding,
    formatAge,
    gcDecision,
    loadSandboxFromDir,
    manualTargetPath,
    normalizeApiUrl,
    normalizeWorkspacePath,
    parseWorktreeList,
    readManualTarget,
    readPetals,
    readStateConfig,
    RESERVED_PORTS,
    sandboxDirFor,
    sandboxMetaPath,
    sanitizeName,
    saveSandbox,
    stateDirFor,
    writeManualTarget,
    writePluginsEnabled,
    writePluginTrust,
} from "../../scripts/sandbox/lib/index.mjs";

const dirs: string[] = [];
function tmp(prefix = "sandbox-test-"): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}
afterEach(() => {
    while (dirs.length > 0) {
        rmSync(dirs.pop() as string, { recursive: true, force: true });
    }
});

function writeJson(file: string, value: unknown): void {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify(value, null, 2));
}

describe("worktree parsing and naming", () => {
    it("parses primary and linked worktrees including detached HEAD", () => {
        const output = [
            "worktree /repo/main path",
            "HEAD aaaa",
            "branch refs/heads/main",
            "",
            "worktree /repo/feature-one",
            "HEAD bbbb",
            "branch refs/heads/feat/one",
            "",
            "worktree /repo/detached",
            "HEAD cccc",
            "detached",
            "",
        ].join("\n");
        expect(parseWorktreeList(output)).toEqual([
            { path: "/repo/main path", branch: "main", head: "aaaa" },
            { path: "/repo/feature-one", branch: "feat/one", head: "bbbb" },
            { path: "/repo/detached", branch: "detached", head: "cccc" },
        ]);
    });

    it("sanitizes names and rejects empty shapes", () => {
        expect(sanitizeName("Feature Branch")).toBe("feature-branch");
        expect(sanitizeName("UPPER_case-1.2")).toBe("upper_case-1.2");
        expect(() => sanitizeName(" !!! ")).toThrow(/empty after sanitization/);
    });
});

describe("shared state layout and config", () => {
    it("runs sandbox containers as the host uid/gid so workspace files stay accessible", () => {
        expect(containerUserEnv(1001, 1001)).toEqual(["-e", "PUID=1001", "-e", "PGID=1001"]);
        expect(containerUserEnv(0, 0)).toEqual(["-e", "PUID=0", "-e", "PGID=0"]);
        expect(containerUserEnv(null, null)).toEqual([]);
    });

    it("anchors state under the primary worktree and never mixes per-worktree dirs", () => {
        const stateDir = stateDirFor("/repo");
        expect(stateDir).toBe("/repo/.local/sandbox");
        expect(sandboxDirFor(stateDir, "feat-x")).toBe("/repo/.local/sandbox/sandboxes/feat-x");
        expect(ephemeralCiDir(stateDir)).toBe("/repo/.local/sandbox/ephemeral/ci");
        expect(containerNameFor("abc12345", "feat-x")).toBe("quipulo-sbx-abc12345-feat-x");
    });

    it("returns defaults when no state config exists, and applies overrides", () => {
        const stateDir = tmp("state-");
        expect(readStateConfig(stateDir).portRange).toEqual(DEFAULT_CONFIG.portRange);
        writeJson(join(stateDir, "config.json"), { portRange: [7000, 7010], maxRunning: 2 });
        const cfg = readStateConfig(stateDir);
        expect(cfg.portRange).toEqual([7000, 7010]);
        expect(cfg.maxRunning).toBe(2);
        expect(cfg.image).toBe(DEFAULT_CONFIG.image);
    });

    it("rejects malformed state config", () => {
        const stateDir = tmp("state-");
        writeJson(join(stateDir, "config.json"), { portRange: [10] });
        expect(() => readStateConfig(stateDir)).toThrow(/portRange/);
    });
});

describe("manual target file and sandbox binding", () => {
    it("uses .local/siyuan.json for the optional manual target", () => {
        const wt = tmp("wt-");
        const file = manualTargetPath(wt);
        expect(file).toBe(join(wt, ".local", "siyuan.json"));
        expect(readManualTarget(wt)).toMatchObject({ data: null, error: null });
        writeJson(file, { siyuanWorkspace: "/ws", siyuanApi: "http://127.0.0.1:6807", siyuanToken: "tok" });
        expect(readManualTarget(wt).data).toMatchObject({ siyuanWorkspace: "/ws", siyuanToken: "tok" });
    });

    it("reports malformed manual config without throwing", () => {
        const wt = tmp("wt-");
        mkdirSync(join(wt, ".local"), { recursive: true });
        writeFileSync(join(wt, ".local", "siyuan.json"), "{ bad json");
        const result = readManualTarget(wt);
        expect(result.data).toBeNull();
        expect(result.error).toContain("siyuan.json");
    });

    it("writes and merges the manual target atomically with 0600 permissions", () => {
        const wt = tmp("wt-");
        const ws = tmp("SiYuan-");
        const first = writeManualTarget(wt, { workspace: ws, api: "http://127.0.0.1:7001/" });
        expect(first).toEqual({ siyuanWorkspace: ws, siyuanApi: "http://127.0.0.1:7001" });
        const file = manualTargetPath(wt);
        expect(statSync(file).mode & 0o777).toBe(0o600);
        const second = writeManualTarget(wt, { token: "secret-token" });
        expect(second).toEqual({
            siyuanWorkspace: ws,
            siyuanApi: "http://127.0.0.1:7001",
            siyuanToken: "secret-token",
        });
        expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(second);
        expect(statSync(file).mode & 0o777).toBe(0o600);
    });

    it("validates workspace paths and API URLs before writing", () => {
        const wt = tmp("wt-");
        const ws = tmp("SiYuan-");
        expect(normalizeWorkspacePath(ws)).toBe(ws);
        expect(normalizeApiUrl("https://example.test:8443/")).toBe("https://example.test:8443");
        expect(() => normalizeWorkspacePath(join(ws, "missing"))).toThrow(/does not exist/);
        expect(() => normalizeApiUrl("ftp://127.0.0.1:6807")).toThrow(/http/);
        expect(() => normalizeApiUrl("http://127.0.0.1:6807?x=1")).toThrow(/query or hash/);
        expect(() => writeManualTarget(wt, { workspace: join(ws, "missing") })).toThrow(/does not exist/);
        expect(() => writeManualTarget(wt, {})).toThrow(/Nothing to set/);
    });

    it("refuses to overwrite malformed manual config and clear removes it", () => {
        const wt = tmp("wt-");
        const ws = tmp("SiYuan-");
        mkdirSync(join(wt, ".local"), { recursive: true });
        writeFileSync(join(wt, ".local", "siyuan.json"), "{ broken");
        expect(() => writeManualTarget(wt, { workspace: ws })).toThrow(/siyuan.json/);
        expect(clearManualTarget(wt)).toBe(true);
        expect(clearManualTarget(wt)).toBe(false);
        expect(existsSync(manualTargetPath(wt))).toBe(false);
    });

    it("derives the binding for a worktree from sandbox metadata", () => {
        const stateDir = tmp("state-");
        const wtA = join(tmp("repo-"), "wt-a");
        const wtB = join(tmp("repo-"), "wt-b");
        saveSandbox({
            name: "sbx-a",
            dir: sandboxDirFor(stateDir, "sbx-a"),
            hostPort: 6901,
            token: "tok-a",
            worktree: wtA,
            workspace: "/ws/a",
        });
        saveSandbox({
            name: "sbx-b",
            dir: sandboxDirFor(stateDir, "sbx-b"),
            hostPort: 6902,
            token: "tok-b",
            worktree: wtB,
            workspace: "/ws/b",
        });
        expect(findSandboxBinding(stateDir, wtA)).toEqual({
            name: "sbx-a",
            workspace: "/ws/a",
            api: "http://127.0.0.1:6901",
            token: "tok-a",
        });
        expect(findSandboxBinding(stateDir, join(tmp("repo-"), "unbound"))).toBeNull();
    });

    it("stores sandbox metadata with 0600 permissions", () => {
        const dir = sandboxDirFor(tmp("state-"), "sbx");
        saveSandbox({ name: "sbx", dir, hostPort: 6901, token: "tok", worktree: "/wt" });
        expect(statSync(sandboxMetaPath(dir)).mode & 0o777).toBe(0o600);
    });
});

describe("port allocation", () => {
    it("skips taken, reserved 6807, and busy ports", async () => {
        const probed: number[] = [];
        const port = await allocatePort({
            range: [6806, 6810],
            taken: [6806],
            reserved: RESERVED_PORTS,
            probe: async (candidate) => {
                probed.push(candidate);
                return candidate === 6807 || candidate === 6808;
            },
        });
        expect(port).toBe(6809);
        expect(probed).not.toContain(6806);
        expect(probed).not.toContain(6807);
    });

    it("never allocates production 6807 even in a custom range", async () => {
        const port = await allocatePort({
            range: [6807, 6808],
            reserved: RESERVED_PORTS,
            probe: async () => false,
        });
        expect(port).toBe(6808);
    });

    it("fails loudly when the pool is exhausted", async () => {
        await expect(allocatePort({
            range: [6901, 6902],
            taken: [6901],
            probe: async () => true,
        })).rejects.toThrow(/No free sandbox port/);
    });
});

describe("SiYuan workspace plugin state", () => {
    function fakeWorkspace(): string {
        const ws = tmp("ws-");
        writeJson(join(ws, "conf", "conf.json"), { api: { token: "tok" }, bazaar: { trust: false }, other: 1 });
        writeJson(join(ws, "data", "plugins", "dir-a", "plugin.json"), { name: "siyuan-plugin-quipulo" });
        writeJson(join(ws, "data", "storage", "petal", "petals.json"), [
            { name: "other-plugin", enabled: false, extra: "keep" },
        ]);
        return ws;
    }

    it("discovers plugins by manifest name, not directory name", () => {
        const ws = fakeWorkspace();
        expect(discoverPluginNames(ws)).toEqual(["siyuan-plugin-quipulo"]);
        expect(disabledPlugins(ws)).toEqual(["siyuan-plugin-quipulo"]);
        expect(enabledPlugins(ws)).toEqual({ "other-plugin": false });
    });

    it("enables plugins while preserving existing petals entries", () => {
        const ws = fakeWorkspace();
        writePluginsEnabled(ws, ["siyuan-plugin-quipulo"]);
        expect(enabledPlugins(ws)).toEqual({ "other-plugin": false, "siyuan-plugin-quipulo": true });
        expect(readPetals(ws).find(entry => entry.name === "other-plugin")).toMatchObject({ extra: "keep", enabled: false });
        expect(disabledPlugins(ws)).toEqual([]);
    });

    it("writes bazaar.trust without dropping other conf fields", () => {
        const ws = fakeWorkspace();
        expect(bazaarTrust(ws)).toBe(false);
        writePluginTrust(ws);
        expect(bazaarTrust(ws)).toBe(true);
        const conf = JSON.parse(readFileSync(join(ws, "conf", "conf.json"), "utf8")) as {
            other?: number;
            api?: { token?: string };
        };
        expect(conf.other).toBe(1);
        expect(conf.api?.token).toBe("tok");
    });
});

describe("metadata and cleanup decisions", () => {
    it("persists and loads sandbox metadata without the transient dir field", () => {
        const dir = join(tmp("dir-"), "feat-x");
        saveSandbox({ name: "feat-x", dir, hostPort: 6901, token: "tok", worktree: "/repo/wt" });
        expect(JSON.parse(readFileSync(join(dir, ".sandbox.json"), "utf8"))).not.toHaveProperty("dir");
        expect(loadSandboxFromDir(dir)).toMatchObject({
            name: "feat-x",
            dir,
            hostPort: 6901,
            token: "tok",
        });
        expect(existsSync(join(dir, ".sandbox.json"))).toBe(true);
    });

    it("chooses GC actions by status, TTL, pin, and idle window", () => {
        const base = { pinned: false, now: 1000, maxTtlAt: 2000, lastUsedAt: 1000, idleTtlMinutes: 10 };
        expect(gcDecision({ ...base, status: "orphan" })).toBe("orphan");
        expect(gcDecision({ ...base, status: "running", maxTtlAt: 999 })).toBe("destroy");
        expect(gcDecision({ ...base, status: "running", maxTtlAt: 999, pinned: true })).toBe("warn-pinned-max");
        expect(gcDecision({ ...base, status: "running", lastUsedAt: 100 })).toBe("hibernate");
        expect(gcDecision({ ...base, status: "running", lastUsedAt: 100, pinned: true })).toBe("keep-pinned");
        expect(gcDecision({ ...base, status: "hibernated", lastUsedAt: 100 })).toBeNull();
        expect(gcDecision({ ...base, status: "running", lastUsedAt: 950 })).toBeNull();
    });

    it("formats durations for list/list-status columns", () => {
        expect(formatAge(42)).toBe("42s");
        expect(formatAge(125)).toBe("2m");
        expect(formatAge(3 * 3600 + 5 * 60)).toBe("3h05m");
        expect(formatAge(86400 + 7200)).toBe("1d02h");
    });
});
