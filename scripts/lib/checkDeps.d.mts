/**
 * Type declarations for `checkDeps.mjs`.
 *
 * Gate scripts are `.mjs` so they run directly with `node scripts/check-deps.mjs` (no build step),
 * but tests are TypeScript — so add declarations instead of disabling type checking in tests.
 */

export interface SourceFile {
    path: string;
    text: string;
}

export interface Issue {
    path: string;
    message: string;
}

/** Collect static / dynamic imports and requires in a source file */
export declare function importsOf(text: string): string[];

/** Forbidden dependencies per package (keyed by `packages/<dir>/` directory name) */
export declare const PACKAGE_FORBIDDEN: Record<string, string[]>;

/** Extract package dir name from a path; null when outside packages */
export declare function packageDirOf(path: string): string | null;

/** New packages must explicitly declare dependency policy */
export declare function checkPackagePolicies(o: {
    packageSrc: Record<string, string>;
    policies: Record<string, unknown>;
}): Issue[];

/** Dependency direction: packages/* must not import platform deps or depend on host */
export declare function checkSourceDeps(files: SourceFile[]): Issue[];

/** vite.aliases.ts and tsconfig.json paths must match */
export declare function checkAliasConsistency(o: {
    packageSrc: Record<string, string>;
    tsPaths: Record<string, string[]> | undefined;
}): Issue[];

/** kernel.js artifact has zero DOM */
export declare function checkKernelArtifact(text: string): Issue[];
