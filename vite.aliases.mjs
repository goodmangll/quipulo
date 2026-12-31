/**
 * Package aliases — **single source of truth**.
 *
 * `packages/*` are not built separately or published to npm: host bundlers resolve their source
 * directly via aliases. Both vite configs and vitest need them, and
 * `scripts/check-deps.mjs` compares them against tsconfig paths, so this is `.mjs` to let
 * **CLI and TS config import the same file** (TS gets types from `vite.aliases.d.mts`).
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

/** Package name prefix → source directory (relative to repo root) */
export const PACKAGE_SRC = {
    "@quipulo/core": "packages/core/src",
    "@quipulo/i18n": "packages/i18n/src",
    "@quipulo/siyuan-client": "packages/siyuan-client/src",
    "@quipulo/ui": "packages/ui/src",
};

/** Alias map for vite / vitest (prefix replacement, so `@quipulo/core/model/date` resolves) */
export const alias = Object.fromEntries(
    Object.entries(PACKAGE_SRC).map(([name, dir]) => [name, resolve(root, dir)]),
);
