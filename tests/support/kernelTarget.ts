import type { SiyuanTarget } from "../../scripts/sandbox/lib/index.mjs";
import process from "node:process";
/**
 * Which SiYuan kernel integration tests hit — one shared resolver decides.
 *
 * Precedence: SIYUAN_* env (per field) → sandbox binding for this worktree → `.local/siyuan.json`
 * → defaults for the primary worktree. A linked worktree with no sandbox binding or manual target
 * resolves to no target instead of silently hitting the daily 6807 workspace.
 */
import { fileURLToPath } from "node:url";
import { resolveSiyuanTargetForWorktree } from "../../scripts/sandbox/lib/index.mjs";

export type KernelTarget = SiyuanTarget & { worktree: string; mainRoot: string };

/** Root of the repo containing this file (in a worktree, that worktree's root) */
export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Integration test entry: resolve using this worktree's sandbox binding or manual target. */
export function kernelTarget(): KernelTarget {
    return resolveSiyuanTargetForWorktree({ worktree: REPO_ROOT }) as KernelTarget;
}

/** For "skip" logs: state the exact target and source, or why there is no target. */
export function describeKernelTarget(target: KernelTarget): string {
    if (!target.api || !target.token) {
        return target.missingReason ?? target.configError ?? "no SiYuan target";
    }
    return `${target.api} (api source ${target.apiSource}, token source ${target.tokenSource})`;
}

/** In CI/integration jobs, an unavailable kernel must fail instead of silently skipping every suite. */
export function failIfKernelRequired(reachable: boolean, target: KernelTarget): void {
    if (reachable || process.env.QUIPULO_TEST_REQUIRE_KERNEL !== "1") {
        return;
    }
    throw new Error(`QUIPULO_TEST_REQUIRE_KERNEL=1 but the integration kernel is unavailable: ${describeKernelTarget(target)}`);
}
