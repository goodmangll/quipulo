/**
 * Minimal structural types for SiYuan kernel Agent capabilities.
 *
 * Kept independent of the `siyuan` package so the kernel runtime and tests can use plain
 * objects (and so the goja bundle carries no host API dependency).
 */

export interface AgentEffectFlags {
    localRead?: boolean;
    localWrite?: boolean;
    dataEgress?: boolean;
    externalCost?: boolean;
}

export interface AgentCapabilityConfig {
    title?: string;
    description: string;
    inputSchema: Record<string, unknown>;
    outputSchema?: Record<string, unknown>;
    effects?: AgentEffectFlags;
    actionEffects?: Record<string, AgentEffectFlags>;
}

export type AgentCapabilityHandler = (input: Record<string, unknown>) => unknown | Promise<unknown>;

export interface AgentCapabilityRegistry {
    registerCapability: (name: string, config: AgentCapabilityConfig, handler: AgentCapabilityHandler) => Promise<unknown>;
    unregisterCapability: (name: string) => Promise<void>;
}

export interface AgentLoggerLike {
    info?: (...args: unknown[]) => unknown;
    warn?: (...args: unknown[]) => unknown;
    error?: (...args: unknown[]) => unknown;
}
