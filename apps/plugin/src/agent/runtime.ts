/**
 * Kernel Agent capability lifecycle.
 *
 * Read capability is always registered when the kernel exposes the Agent API. The write
 * capability is registered only while `settings.agentAllowWrites === true`; the setting is
 * re-read at execution time too, so a stale watcher event cannot leave writes callable.
 */

import type { QuipuloSettings } from "../settings";
import type {
    AgentCapabilityConfig, AgentCapabilityHandler, AgentCapabilityRegistry, AgentLoggerLike,
} from "./types";
import { READ_CAPABILITY, WRITE_CAPABILITY } from "./capabilities";
import { messageOf } from "./errors";
import { createReadHandler, createWriteHandler } from "./tools";

export const READ_CAPABILITY_NAME = "tasks_read";
export const WRITE_CAPABILITY_NAME = "tasks_write";

export interface AgentRuntimeDeps {
    agent?: AgentCapabilityRegistry;
    logger?: AgentLoggerLike;
    loadSettings: () => Promise<QuipuloSettings>;
    saveSettings: (settings: QuipuloSettings) => Promise<void>;
    /** Subscribe to settings-file changes; returns an unsubscribe function. */
    subscribeSettings?: (onChange: () => Promise<void> | void) => Promise<() => Promise<void> | void>;
    now?: () => Date;
}

export interface AgentRuntime {
    start: () => Promise<void>;
    stop: () => Promise<void>;
    syncSettings: () => Promise<void>;
    isWriteRegistered: () => boolean;
}

export function createAgentRuntime(deps: AgentRuntimeDeps): AgentRuntime {
    const log = deps.logger;
    const readHandler: AgentCapabilityHandler = createReadHandler({ now: deps.now, logger: deps.logger });
    const writeHandler: AgentCapabilityHandler = createWriteHandler({
        now: deps.now,
        logger: deps.logger,
        loadSettings: deps.loadSettings,
        saveSettings: deps.saveSettings,
    });

    let started = false;
    let stopped = false;
    let readRegistered = false;
    let writeRegistered = false;
    let unsubscribe: (() => Promise<void> | void) | null = null;
    let queue: Promise<void> = Promise.resolve();

    async function enqueue<T>(task: () => Promise<T>): Promise<T> {
        const result = queue.then(task, task);
        queue = result.then(() => undefined, () => undefined);
        return result;
    }

    async function register(name: string, config: AgentCapabilityConfig, handler: AgentCapabilityHandler): Promise<boolean> {
        if (!deps.agent) {
            return false;
        }
        try {
            await deps.agent.registerCapability(name, config, handler);
            log?.info?.(`[Quipulo] registered Agent capability ${name}`);
            return true;
        } catch (error) {
            log?.error?.(`[Quipulo] failed to register Agent capability ${name}: ${messageOf(error)}`);
            return false;
        }
    }

    async function ensureRead(): Promise<void> {
        if (readRegistered || !deps.agent) {
            return;
        }
        readRegistered = await register(READ_CAPABILITY_NAME, READ_CAPABILITY, readHandler);
    }

    async function ensureWrite(): Promise<void> {
        if (writeRegistered || !deps.agent) {
            return;
        }
        writeRegistered = await register(WRITE_CAPABILITY_NAME, WRITE_CAPABILITY, writeHandler);
    }

    async function removeWrite(): Promise<void> {
        if (!writeRegistered || !deps.agent) {
            return;
        }
        try {
            await deps.agent.unregisterCapability(WRITE_CAPABILITY_NAME);
            writeRegistered = false;
            log?.info?.(`[Quipulo] unregistered Agent capability ${WRITE_CAPABILITY_NAME}`);
        } catch (error) {
            log?.warn?.(`[Quipulo] failed to unregister Agent capability ${WRITE_CAPABILITY_NAME}: ${messageOf(error)}`);
        }
    }

    async function syncInternal(): Promise<void> {
        if (stopped) {
            return;
        }
        await ensureRead();
        if (!deps.agent) {
            return;
        }
        let settings: QuipuloSettings;
        try {
            settings = await deps.loadSettings();
        } catch (error) {
            log?.warn?.(`[Quipulo] could not load settings for Agent tools: ${messageOf(error)}`);
            return;
        }
        if (settings.agentAllowWrites === true) {
            await ensureWrite();
        } else {
            await removeWrite();
        }
    }

    const runtime: AgentRuntime = {
        async start(): Promise<void> {
            return enqueue(async () => {
                if (started) {
                    return;
                }
                started = true;
                stopped = false;
                if (!deps.agent) {
                    log?.warn?.("[Quipulo] Agent capability API is unavailable; Agent tools are disabled");
                    return;
                }
                await syncInternal();
                if (deps.subscribeSettings && !unsubscribe) {
                    try {
                        unsubscribe = await deps.subscribeSettings(async () => runtime.syncSettings());
                    } catch (error) {
                        log?.warn?.(`[Quipulo] failed to watch plugin settings: ${messageOf(error)}`);
                    }
                }
            });
        },
        async stop(): Promise<void> {
            return enqueue(async () => {
                if (!started && !stopped) {
                    return;
                }
                stopped = true;
                started = false;
                const off = unsubscribe;
                unsubscribe = null;
                if (off) {
                    try {
                        await off();
                    } catch (error) {
                        log?.warn?.(`[Quipulo] failed to stop settings watcher: ${messageOf(error)}`);
                    }
                }
                await removeWrite();
                if (readRegistered && deps.agent) {
                    try {
                        await deps.agent.unregisterCapability(READ_CAPABILITY_NAME);
                        log?.info?.(`[Quipulo] unregistered Agent capability ${READ_CAPABILITY_NAME}`);
                    } catch (error) {
                        log?.warn?.(`[Quipulo] failed to unregister Agent capability ${READ_CAPABILITY_NAME}: ${messageOf(error)}`);
                    }
                    readRegistered = false;
                }
            });
        },
        async syncSettings(): Promise<void> {
            return enqueue(syncInternal);
        },
        isWriteRegistered(): boolean {
            return writeRegistered;
        },
    };
    return runtime;
}
