/** See appGuards.mjs. Types only; logic is not duplicated. */
export interface Issue {
    file: string;
    line?: number;
    message: string;
}

export interface GuardResult {
    ok: boolean;
    issues: Issue[];
}

export declare const JS_SOURCE_ROOTS: string[];

export declare function checkBundleFresh(input: {
    bundleMtimeMs: number | null;
    bundleSize?: number;
    sources: { path: string; mtimeMs: number }[];
}): GuardResult;

export declare function checkNoDuplicateSemantics(files: { path: string; text: string }[]): GuardResult;

export declare function checkApkManifest(
    badging: string,
    expect: { applicationId?: string; label?: string; abi?: string },
): GuardResult;

export declare const KNOWN_DUPLICATE_SEMANTICS: Record<string, { count: number; why?: string }>;

export declare function applyKnownDebt(
    result: GuardResult,
    known?: Record<string, { count: number; why?: string }>,
): GuardResult;

export declare function checkAppLayout(exists: (relPath: string) => boolean, roots?: string[]): GuardResult;
