import process from "node:process";
/**
 * Resolution rules for "which SiYuan kernel scripts and integration tests hit".
 *
 * Why this unit-test group exists: a wrong resolver does not error — it silently hits the daily
 * production workspace. The precedence and the linked-worktree safety rule are pinned here.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_API, resolveSiyuanTarget } from "../../scripts/sandbox/lib/index.mjs";
import { failIfKernelRequired } from "./kernelTarget";

const binding = {
    name: "sbx",
    workspace: "/ws/sandbox",
    api: "http://127.0.0.1:6901",
    token: "sandbox-tok",
};

describe("primary worktree defaults", () => {
    it("uses 6807 and the default token file when nothing else is configured", () => {
        const t = resolveSiyuanTarget({ isPrimary: true, defaultToken: "tok-from-file\n", defaultWorkspace: "/prod/SiYuan" });
        expect(t.api).toBe(DEFAULT_API);
        expect(t.apiSource).toBe("default");
        expect(t.token).toBe("tok-from-file");
        expect(t.tokenSource).toBe("file");
        expect(t.workspace).toBe("/prod/SiYuan");
        expect(t.workspaceSource).toBe("default");
    });

    it("missing default token is reported as none, not an error", () => {
        const t = resolveSiyuanTarget({ isPrimary: true });
        expect(t.api).toBe(DEFAULT_API);
        expect(t.token).toBeNull();
        expect(t.tokenSource).toBe("none");
        expect(t.missingReason).toContain("API token");
    });
});

describe("manual target and sandbox binding", () => {
    it("manual .local/siyuan.json values override defaults", () => {
        const t = resolveSiyuanTarget({
            isPrimary: true,
            manual: {
                siyuanWorkspace: "/ws/manual",
                siyuanApi: "http://127.0.0.1:32771",
                siyuanToken: "manual-tok",
            },
            defaultToken: "prod-tok\n",
        });
        expect(t.workspace).toBe("/ws/manual");
        expect(t.api).toBe("http://127.0.0.1:32771");
        expect(t.apiSource).toBe("config");
        expect(t.token).toBe("manual-tok");
        expect(t.tokenSource).toBe("config");
    });

    it("binding overrides manual config in a linked worktree", () => {
        const t = resolveSiyuanTarget({
            isPrimary: false,
            binding,
            manual: { siyuanWorkspace: "/ws/manual", siyuanApi: "http://127.0.0.1:32771", siyuanToken: "manual-tok" },
        });
        expect(t.workspace).toBe(binding.workspace);
        expect(t.workspaceSource).toBe("sandbox");
        expect(t.api).toBe(binding.api);
        expect(t.apiSource).toBe("sandbox");
        expect(t.token).toBe(binding.token);
        expect(t.tokenSource).toBe("sandbox");
        expect(t.bindingName).toBe("sbx");
    });

    it("handles binding metadata with hostPort and no explicit api field", () => {
        const t = resolveSiyuanTarget({
            isPrimary: false,
            binding: { name: "sbx", workspace: "/ws/sandbox", hostPort: 6902, token: "tok" },
        });
        expect(t.api).toBe("http://127.0.0.1:6902");
        expect(t.apiSource).toBe("sandbox");
    });
});

describe("environment has highest priority per field", () => {
    it("env API and token beat binding and manual", () => {
        const t = resolveSiyuanTarget({
            isPrimary: false,
            env: { SIYUAN_API_URL: "http://127.0.0.1:40000", SIYUAN_API_TOKEN: "env-tok" },
            binding,
            manual: { siyuanApi: "http://127.0.0.1:32771", siyuanToken: "manual-tok" },
        });
        expect(t.api).toBe("http://127.0.0.1:40000");
        expect(t.apiSource).toBe("env");
        expect(t.token).toBe("env-tok");
        expect(t.tokenSource).toBe("env");
        // Unset fields still fall through to the binding.
        expect(t.workspace).toBe(binding.workspace);
        expect(t.workspaceSource).toBe("sandbox");
    });

    it("only SIYUAN_API_URL set leaves token from manual config", () => {
        const t = resolveSiyuanTarget({
            isPrimary: true,
            env: { SIYUAN_API_URL: "http://127.0.0.1:40000" },
            manual: { siyuanApi: "http://127.0.0.1:32771", siyuanToken: "manual-tok" },
        });
        expect(t.api).toBe("http://127.0.0.1:40000");
        expect(t.token).toBe("manual-tok");
        expect(t.tokenSource).toBe("config");
    });

    it("supports legacy SIYUAN_URL / SIYUAN_TOKEN aliases", () => {
        const t = resolveSiyuanTarget({
            isPrimary: false,
            env: { SIYUAN_URL: "http://127.0.0.1:41000", SIYUAN_TOKEN: "legacy-tok" },
        });
        expect(t.api).toBe("http://127.0.0.1:41000");
        expect(t.token).toBe("legacy-tok");
    });

    it("empty / whitespace-only values count as unset", () => {
        const t = resolveSiyuanTarget({
            isPrimary: true,
            env: { SIYUAN_API_URL: "   ", SIYUAN_API_TOKEN: "" },
            manual: { siyuanApi: "http://127.0.0.1:32771" },
            defaultToken: "file-tok\n",
        });
        expect(t.api).toBe("http://127.0.0.1:32771");
        expect(t.token).toBe("file-tok");
    });
});

describe("linked worktree safety", () => {
    it("no binding / manual / env → no target, never fallback to 6807", () => {
        const t = resolveSiyuanTarget({ isPrimary: false, defaultToken: "prod-tok\n", defaultWorkspace: "/prod/SiYuan" });
        expect(t.api).toBeNull();
        expect(t.apiSource).toBe("none");
        expect(t.token).toBeNull();
        expect(t.tokenSource).toBe("none");
        expect(t.workspace).toBeNull();
        expect(t.missingReason).toContain("Linked worktree has no sandbox binding");
    });

    it("explicit env target in a linked worktree is allowed", () => {
        const t = resolveSiyuanTarget({
            isPrimary: false,
            env: { SIYUAN_API_URL: "http://127.0.0.1:42000", SIYUAN_API_TOKEN: "env-tok" },
        });
        expect(t.api).toBe("http://127.0.0.1:42000");
        expect(t.token).toBe("env-tok");
        expect(t.missingReason).toBeNull();
    });

    it("manual config in a linked worktree is allowed", () => {
        const t = resolveSiyuanTarget({
            isPrimary: false,
            manual: { siyuanApi: "http://127.0.0.1:32771", siyuanToken: "manual-tok" },
        });
        expect(t.api).toBe("http://127.0.0.1:32771");
        expect(t.tokenSource).toBe("config");
    });
});

describe("bad manual config diagnostics and trimming", () => {
    it("passes through manual error and still uses primary defaults", () => {
        const t = resolveSiyuanTarget({
            isPrimary: true,
            manualError: "Cannot read /ws/.local/siyuan.json: bad json",
            defaultToken: "prod-tok\n",
        });
        expect(t.api).toBe(DEFAULT_API);
        expect(t.token).toBe("prod-tok");
        expect(t.configError).toContain("siyuan.json");
    });

    it("trims leading/trailing whitespace in env and manual values", () => {
        const t = resolveSiyuanTarget({
            isPrimary: true,
            manual: { siyuanToken: "  pad-tok\n", siyuanApi: "  http://127.0.0.1:33333 \n" },
        });
        expect(t.token).toBe("pad-tok");
        expect(t.api).toBe("http://127.0.0.1:33333");
    });
});

describe("failIfKernelRequired", () => {
    it("throws when the environment requires a kernel but none is reachable", () => {
        const prev = process.env.QUIPULO_TEST_REQUIRE_KERNEL;
        try {
            process.env.QUIPULO_TEST_REQUIRE_KERNEL = "1";
            const target = { api: "", token: "", worktree: "/w", mainRoot: "/w" } as unknown as Parameters<typeof failIfKernelRequired>[1];
            expect(() => failIfKernelRequired(false, target)).toThrow(/QUIPULO_TEST_REQUIRE_KERNEL/);
            expect(() => failIfKernelRequired(true, target)).not.toThrow();
            delete process.env.QUIPULO_TEST_REQUIRE_KERNEL;
            expect(() => failIfKernelRequired(false, target)).not.toThrow();
        } finally {
            if (prev === undefined) {
                delete process.env.QUIPULO_TEST_REQUIRE_KERNEL;
            } else {
                process.env.QUIPULO_TEST_REQUIRE_KERNEL = prev;
            }
        }
    });
});
