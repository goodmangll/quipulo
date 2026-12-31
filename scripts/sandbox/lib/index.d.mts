export interface SandboxConfig {
    image: string;
    memLimit: string;
    cpus: string;
    idleTtlMinutes: number;
    maxTtlDays: number;
    maxRunning: number;
    minFreeGb: number;
    notebookName: string;
    trashTtlDays: number;
    heartbeatMinutes: number;
    portRange: [number, number];
}

export interface SandboxTarget {
    workspace: string;
    hostPort: number;
    token: string;
}

export interface WorktreeEntry {
    path: string;
    branch: string;
    head: string;
}

export interface GcDecisionInput {
    status: "orphan" | "hibernated" | "running";
    pinned: boolean;
    now: number;
    maxTtlAt: number;
    lastUsedAt: number;
    idleTtlMinutes: number;
}

export type GcDecision = "orphan" | "warn-pinned-max" | "destroy" | "hibernate" | "keep-pinned" | null;

export type WorkspaceSource = "env" | "sandbox" | "config" | "default" | "none";
export type ApiSource = "env" | "sandbox" | "config" | "default" | "none";
export type TokenSource = "env" | "sandbox" | "config" | "file" | "none";

export interface SiyuanTargetBinding {
    name?: string;
    workspace: string;
    api?: string;
    hostPort?: number;
    token: string;
}

export interface SiyuanTarget {
    workspace: string | null;
    workspaceSource: WorkspaceSource;
    api: string | null;
    apiSource: ApiSource;
    token: string | null;
    tokenSource: TokenSource;
    bindingName: string | null;
    configError: string | null;
    missingReason: string | null;
    isPrimary: boolean;
    worktree?: string;
    mainRoot?: string;
}

export interface ResolveSiyuanTargetInput {
    env?: Record<string, string | undefined>;
    isPrimary?: boolean;
    binding?: SiyuanTargetBinding | null;
    manual?: Record<string, unknown> | null;
    manualError?: string | null;
    defaultToken?: string | null;
    defaultWorkspace?: string | null;
}

export interface ManualTargetResult {
    data: Record<string, unknown> | null;
    error: string | null;
    path: string;
}

export const DEFAULT_CONFIG: Readonly<SandboxConfig>;
export const DEFAULT_API: string;
export const MANUAL_TARGET_FILENAME: string;
export const RESERVED_PORTS: readonly number[];

export function stateDirFor(mainRoot: string): string;
export function stateConfigPath(stateDir: string): string;
export function sandboxDirFor(stateDir: string, name: string): string;
export function trashDirFor(stateDir: string): string;
export function auditLogPath(stateDir: string): string;
export function ephemeralCiDir(stateDir: string): string;

export function readStateConfig(stateDir: string): SandboxConfig;

export function containerUserEnv(uid?: number | null, gid?: number | null): string[];
export function parseWorktreeList(output: string): WorktreeEntry[];
export function sanitizeName(name: string): string;

export function allocatePort(options: {
    range: [number, number];
    taken?: number[];
    reserved?: readonly number[];
    probe?: (port: number) => Promise<boolean>;
}): Promise<number>;

export function bazaarTrust(workspace: string): boolean;
export function writePluginTrust(workspace: string): void;
export function discoverPluginNames(workspace: string): string[];
export function readPetals(workspace: string): Record<string, unknown>[];
export function enabledPlugins(workspace: string): Record<string, boolean>;
export function disabledPlugins(workspace: string): string[];
export function writePluginsEnabled(workspace: string, names: string[]): void;

export function containerNameFor(repoId: string, name: string): string;
export function formatAge(seconds: number): string;
export function gcDecision(input: GcDecisionInput): GcDecision;
export function sandboxMetaPath(dir: string): string;
export function loadSandboxFromDir(dir: string, fallbackName?: string): Record<string, unknown> | null;
export function saveSandbox(sandbox: Record<string, unknown> & { dir: string }): void;

export function manualTargetPath(worktree: string): string;
export function readManualTarget(worktree: string): ManualTargetResult;
export function findSandboxBinding(stateDir: string, worktreePath: string): SiyuanTargetBinding | null;
export function readDefaultTokenFile(home?: string): string | null;
export function probeDefaultWorkspace(home?: string): string | null;
export function resolveSiyuanTarget(input?: ResolveSiyuanTargetInput): SiyuanTarget;
export function resolveSiyuanTargetForWorktree(options?: {
    worktree?: string;
    env?: Record<string, string | undefined>;
    home?: string;
}): SiyuanTarget;
export function normalizeWorkspacePath(value: string, baseDir?: string): string;
export function normalizeApiUrl(value: string): string;
export interface ManualTargetPatch {
    workspace?: string;
    api?: string;
    token?: string;
}
export function writeManualTarget(
    worktree: string,
    patch?: ManualTargetPatch,
    options?: { baseDir?: string },
): Record<string, unknown>;
export function clearManualTarget(worktree: string): boolean;
