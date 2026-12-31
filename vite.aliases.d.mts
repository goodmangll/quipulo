/**
 * Type declarations for `vite.aliases.mjs`.
 *
 * Aliases are `.mjs` so **CLI scripts and TS config import the same file** —
 * otherwise `scripts/check-deps.mjs` would have to parse `.ts` with regexes, creating two implementations.
 */

/** Package name prefix → source directory */
export declare const PACKAGE_SRC: Record<string, string>;

/** Alias map for vite / vitest (prefix replacement semantics) */
export declare const alias: Record<string, string>;
