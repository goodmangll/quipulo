import type { AgentCapabilityConfig, AgentCapabilityHandler } from "../../src/agent/types";
import type { QuipuloSettings } from "../../src/settings";
import { describe, expect, it, vi } from "vitest";
import { createAgentRuntime, READ_CAPABILITY_NAME, WRITE_CAPABILITY_NAME } from "../../src/agent/runtime";
import { DEFAULT_SETTINGS } from "../../src/settings";

interface Registration {
    config: AgentCapabilityConfig;
    handler: AgentCapabilityHandler;
}

function makeHarness(initial: QuipuloSettings = { ...DEFAULT_SETTINGS }) {
    let settings: QuipuloSettings = { ...initial };
    const registered = new Map<string, Registration>();
    const unregistered: string[] = [];
    const logs: string[] = [];
    let onChange: (() => Promise<void> | void) | null = null;
    let unsubscribed = false;
    const agent = {
        registerCapability: vi.fn(async (name: string, config: AgentCapabilityConfig, handler: AgentCapabilityHandler) => {
            registered.set(name, { config, handler });
            return { name };
        }),
        unregisterCapability: vi.fn(async (name: string) => {
            registered.delete(name);
            unregistered.push(name);
        }),
    };
    const runtime = createAgentRuntime({
        agent,
        logger: {
            info: (m: unknown) => logs.push(String(m)),
            warn: (m: unknown) => logs.push(String(m)),
            error: (m: unknown) => logs.push(String(m)),
        },
        loadSettings: async () => ({ ...settings }),
        saveSettings: async (next) => { settings = { ...next }; },
        now: () => new Date(2026, 8, 25, 10, 0),
        subscribeSettings: async (cb) => {
            onChange = cb;
            return async () => { unsubscribed = true; };
        },
    });
    return {
        runtime,
        agent,
        registered,
        unregistered,
        logs,
        setSettings: (patch: Partial<QuipuloSettings>) => { settings = { ...settings, ...patch }; },
        triggerChange: async () => { await onChange?.(); },
        wasUnsubscribed: () => unsubscribed,
    };
}

describe("kernel Agent capability runtime", () => {
    it("registers read-only capability by default and requires the write setting for writes", async () => {
        const h = makeHarness({ ...DEFAULT_SETTINGS, agentAllowWrites: false });
        await h.runtime.start();

        expect([...h.registered.keys()]).toEqual([READ_CAPABILITY_NAME]);
        expect(h.runtime.isWriteRegistered()).toBe(false);
        const read = h.registered.get(READ_CAPABILITY_NAME)!;
        expect(read.config.effects).toEqual({ localRead: true });
        expect(read.config.actionEffects).toEqual({
            list: { localRead: true },
            get: { localRead: true },
            list_lists: { localRead: true },
        });
        expect(read.config.inputSchema.additionalProperties).toBe(false);

        h.setSettings({ agentAllowWrites: true });
        await h.runtime.syncSettings();
        await h.runtime.syncSettings();
        expect([...h.registered.keys()].sort()).toEqual([READ_CAPABILITY_NAME, WRITE_CAPABILITY_NAME].sort());
        expect(h.registered.get(WRITE_CAPABILITY_NAME)!.config.effects).toEqual({ localWrite: true });
        expect(h.registered.get(WRITE_CAPABILITY_NAME)!.config.actionEffects).toEqual({
            create: { localWrite: true },
            update: { localWrite: true },
            complete: { localWrite: true },
            reopen: { localWrite: true },
        });

        h.setSettings({ agentAllowWrites: false });
        await h.runtime.syncSettings();
        expect(h.registered.has(WRITE_CAPABILITY_NAME)).toBe(false);
        expect(h.runtime.isWriteRegistered()).toBe(false);
        expect(h.unregistered).toContain(WRITE_CAPABILITY_NAME);
        await h.runtime.stop();
        expect(h.registered.size).toBe(0);
        expect(h.wasUnsubscribed()).toBe(true);
    });

    it("registers writes on start when enabled and reacts to settings-file events", async () => {
        const h = makeHarness({ ...DEFAULT_SETTINGS, agentAllowWrites: true });
        await h.runtime.start();
        expect(h.registered.has(WRITE_CAPABILITY_NAME)).toBe(true);

        h.setSettings({ agentAllowWrites: false });
        await h.triggerChange();
        expect(h.registered.has(WRITE_CAPABILITY_NAME)).toBe(false);

        h.setSettings({ agentAllowWrites: true });
        await h.triggerChange();
        expect(h.registered.has(WRITE_CAPABILITY_NAME)).toBe(true);
    });

    it("guards writes at execution time when the setting flips before unregistering", async () => {
        const h = makeHarness({ ...DEFAULT_SETTINGS, agentAllowWrites: true });
        await h.runtime.start();
        const write = h.registered.get(WRITE_CAPABILITY_NAME)!;
        h.setSettings({ agentAllowWrites: false });
        await expect(write.handler({ action: "create", title: "Nope" })).rejects.toThrow(/write_disabled/);
    });

    it("is idempotent on repeated start/stop and ignores a missing Agent API", async () => {
        const h = makeHarness({ ...DEFAULT_SETTINGS, agentAllowWrites: true });
        await h.runtime.start();
        await h.runtime.start();
        expect(h.agent.registerCapability).toHaveBeenCalledTimes(2);
        await h.runtime.stop();
        await h.runtime.stop();
        expect(h.registered.size).toBe(0);

        const logs: string[] = [];
        const runtime = createAgentRuntime({
            loadSettings: async () => ({ ...DEFAULT_SETTINGS }),
            saveSettings: async () => {},
            logger: { warn: (m: unknown) => logs.push(String(m)) },
        });
        await expect(runtime.start()).resolves.toBeUndefined();
        await expect(runtime.stop()).resolves.toBeUndefined();
        expect(logs.some(line => line.includes("Agent capability API is unavailable"))).toBe(true);
    });

    it("logs and keeps read registered when settings cannot be loaded", async () => {
        const registered: string[] = [];
        const logs: string[] = [];
        const runtime = createAgentRuntime({
            agent: {
                registerCapability: async (name) => { registered.push(name); },
                unregisterCapability: async () => {},
            },
            logger: { warn: (m: unknown) => logs.push(String(m)) },
            loadSettings: async () => { throw new Error("disk unavailable"); },
            saveSettings: async () => {},
        });
        await runtime.start();
        expect(registered).toEqual([READ_CAPABILITY_NAME]);
        expect(runtime.isWriteRegistered()).toBe(false);
        expect(logs.some(line => line.includes("could not load settings for Agent tools") && line.includes("disk unavailable"))).toBe(true);
        await runtime.stop();
    });

    it("keeps read registered and logs when write registration throws", async () => {
        const logs: string[] = [];
        const registered: string[] = [];
        const runtime = createAgentRuntime({
            agent: {
                registerCapability: async (name) => {
                    if (name === WRITE_CAPABILITY_NAME) {
                        throw new Error("denied");
                    }
                    registered.push(name);
                },
                unregisterCapability: async () => {},
            },
            logger: { info: (m: unknown) => logs.push(String(m)), error: (m: unknown) => logs.push(String(m)) },
            loadSettings: async () => ({ ...DEFAULT_SETTINGS, agentAllowWrites: true }),
            saveSettings: async () => {},
        });
        await runtime.start();
        expect(registered).toEqual([READ_CAPABILITY_NAME]);
        expect(runtime.isWriteRegistered()).toBe(false);
        expect(logs.some(line => line.includes("failed to register Agent capability tasks_write"))).toBe(true);
        await runtime.stop();
    });
});
