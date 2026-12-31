/**
 * Metro config (React Native's bundler).
 *
 * Two things:
 *   1. **Monorepo support** — `packages/*` are shared source packages, so Metro must be able to see the repo root.
 *   2. **Package aliases reuse the repo-root copy** — we `require("../../vite.aliases.mjs")` directly.
 *
 * About #2: `vite.aliases.mjs` calls itself a "single source" because the two vite configs, vitest,
 * and `scripts/check-deps.mjs` all need the same mapping. Metro is the fifth place that uses it —
 * **copying the mapping table here again would repeat the "write system-ui in 12 places" class of bug.**
 * Node 22+ can load ESM synchronously via `require()`, so we can read it directly here (verified working).
 */
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");
const { PACKAGE_SRC } = require("../../vite.aliases.mjs");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
// ★ **Only use our own node_modules**; do not add the monorepo root:
//   the root has react 18 (needed by web), while RN needs react 19 — having both visible lets Metro resolve the wrong one.
//   `packages/*` source is mapped to absolute paths by the aliases below, so it never goes through node_modules anyway.
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, "node_modules")];
/**
 * ⚠️ **Do not set `disableHierarchicalLookup = true`** (Expo's monorepo docs suggest this).
 *
 * Real-world trap: pnpm's isolated layout puts dependencies at `node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>`,
 * and `<pkg>`'s own dependencies are **sibling symlinks**. With hierarchical lookup disabled, Metro starting from
 * `.../.pnpm/expo@57.../node_modules/expo/src/` cannot find the sibling `expo-modules-core`,
 * so JS bundling fails outright (red screen UnableToResolveError) while **the native build succeeds** —
 * meaning the error only surfaces at runtime.
 */
config.resolver.disableHierarchicalLookup = false;

/** Prefix replacement semantics, identical to the vite side: `@quipulo/core/model/date` → `<root>/packages/core/src/model/date` */
const aliases = Object.entries(PACKAGE_SRC).map(([name, dir]) => [name, path.resolve(workspaceRoot, dir)]);

const defaultResolveRequest = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
    for (const [prefix, dir] of aliases) {
        if (moduleName === prefix || moduleName.startsWith(`${prefix}/`)) {
            const rest = moduleName.slice(prefix.length).replace(/^\//, "");
            return context.resolveRequest(context, path.join(dir, rest), platform);
        }
    }
    return (defaultResolveRequest ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
