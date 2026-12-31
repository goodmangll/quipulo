import { afterEach, describe, expect, it, vi } from "vitest";

interface FakeSiyuan {
    plugin: { name: string; platform: string; lifecycle: Record<string, unknown> };
    logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
    storage: {
        get: (path: string) => Promise<{ text: () => Promise<string> }>;
        put: (path: string, content: string) => Promise<void>;
        watcher: { add: (path: string) => Promise<void>; remove: (path: string) => Promise<void> };
    };
    client: { fetch: ReturnType<typeof vi.fn> };
    agent: {
        registerCapability: (name: string, config: unknown, handler: unknown) => Promise<unknown>;
        unregisterCapability: (name: string) => Promise<void>;
    };
    event: { handler: ((event: { type?: string; detail?: { path?: string } }) => void | Promise<void>) | null };
}

const files = new Map<string, string>();
const registered = new Map<string, unknown>();
const unregistered: string[] = [];
let watchedPaths: string[] = [];
let fake: FakeSiyuan;

function installSiyuan(): void {
    registered.clear();
    unregistered.length = 0;
    watchedPaths = [];
    fake = {
        plugin: { name: "siyuan-plugin-quipulo", platform: "linux", lifecycle: {} },
        logger: { info: vi.fn(async () => {}), warn: vi.fn(async () => {}), error: vi.fn(async () => {}) },
        storage: {
            get: async (path) => {
                if (!files.has(path)) throw new Error("not found");
                return { text: async () => files.get(path)! };
            },
            put: async (path, content) => { files.set(path, content); },
            watcher: {
                add: async (path) => { watchedPaths.push(path); },
                remove: async (path) => { watchedPaths = watchedPaths.filter(p => p !== path); },
            },
        },
        client: { fetch: vi.fn() },
        agent: {
            registerCapability: async (name, config, handler) => {
                registered.set(name, { config, handler });
                return { name };
            },
            unregisterCapability: async (name) => {
                registered.delete(name);
                unregistered.push(name);
            },
        },
        event: { handler: null },
    };
    (globalThis as unknown as { siyuan: FakeSiyuan }).siyuan = fake;
}

async function loadKernel(): Promise<typeof import("../../src/kernel")> {
    vi.resetModules();
    installSiyuan();
    return import("../../src/kernel");
}

afterEach(() => {
    files.clear();
    vi.useRealTimers();
    delete (globalThis as unknown as { siyuan?: unknown }).siyuan;
});

describe("kernel reminder daemon startup", () => {
    it("initializes cursor on first run", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-10-10T10:00:00"));
        const kernel = await loadKernel();
        await kernel.start();
        kernel.stop();
        expect((JSON.parse(files.get("remind-state.json") ?? "{}") as { cursor?: string }).cursor).toBe("202610101000");
    });

    it("skips an old backlog and resets the cursor to now", async () => {
        files.set("remind-state.json", JSON.stringify({ cursor: "202610080900", seen: 1 }));
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-10-10T10:00:00"));
        const kernel = await loadKernel();
        await kernel.start();
        kernel.stop();
        expect((JSON.parse(files.get("remind-state.json") ?? "{}") as { cursor?: string }).cursor).toBe("202610101000");
        expect(fake.logger.info.mock.calls.some(c => String(c[0]).includes("backlog skipped"))).toBe(true);
    });

    it("resets an invalid/empty cursor instead of replaying history", async () => {
        files.set("remind-state.json", JSON.stringify({ cursor: "" }));
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-10-10T10:00:00"));
        const kernel = await loadKernel();
        await kernel.start();
        kernel.stop();
        expect((JSON.parse(files.get("remind-state.json") ?? "{}") as { cursor?: string }).cursor).toBe("202610101000");
    });

    it("does not overlap ticks while a slow webhook is in flight", async () => {
        files.set("remind-state.json", JSON.stringify({ cursor: "202610100959", seen: 0 }));
        files.set("settings.json", JSON.stringify({ webhook: "https://hook.test/notify" }));
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-10-10T10:00:00"));
        let release!: () => void;
        const pending = new Promise<void>((resolve) => { release = resolve; });
        const kernel = await loadKernel();
        let sqlCalls = 0;
        fake.client.fetch.mockImplementation(async (url: string) => {
            if (url === "/api/query/sql") {
                sqlCalls += 1;
                if (sqlCalls === 1) {
                    await pending;
                }
                return { ok: true, status: 200, json: async () => ({ code: 0, data: [
                    { id: "T1", title: "task", remind: "202610101000", due: "20261010", pri: "1", list: "" },
                ] }) };
            }
            if (url === "/api/system/getConf") {
                return { ok: true, status: 200, json: async () => ({ code: 0, data: { conf: { lang: "en_US" } } }) };
            }
            if (url === "/api/network/forwardProxy") {
                return { ok: true, status: 200, json: async () => ({ code: 0, data: { status: 200 } }) };
            }
            return { ok: true, status: 200, json: async () => ({ code: 0, data: {} }) };
        });
        await kernel.start();
        void vi.advanceTimersByTimeAsync(60_000);
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(sqlCalls).toBe(1);
        release();
        await vi.runOnlyPendingTimersAsync();
        kernel.stop();
    });
});

describe("kernel lifecycle: Agent capabilities", () => {
    it("onload registers read, follows settings events for write, and unloads both", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-10-10T10:00:00"));
        await loadKernel();
        const lifecycle = fake.plugin.lifecycle as { onload: () => Promise<void>; onunload: () => Promise<void> };
        await lifecycle.onload();
        expect([...registered.keys()]).toEqual(["tasks_read"]);
        expect(watchedPaths).toEqual(["./"]);

        files.set("settings.json", JSON.stringify({ agentAllowWrites: true }));
        await fake.event.handler?.({ type: "fs-notify", detail: { path: "remind-state.json" } });
        expect([...registered.keys()]).toEqual(["tasks_read"]);
        await fake.event.handler?.({ type: "fs-notify", detail: { path: "settings.json" } });
        expect([...registered.keys()].sort()).toEqual(["tasks_read", "tasks_write"]);

        files.set("settings.json", JSON.stringify({ agentAllowWrites: false }));
        await fake.event.handler?.({ type: "fs-notify", detail: { path: "settings.json" } });
        expect([...registered.keys()]).toEqual(["tasks_read"]);

        await lifecycle.onunload();
        expect(registered.size).toBe(0);
        expect(unregistered).toEqual(["tasks_write", "tasks_read"]);
        expect(watchedPaths).toEqual([]);
        expect(fake.event.handler).toBeNull();
    });
});
