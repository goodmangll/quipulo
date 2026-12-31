/** See releaseCheck.mjs. Types only; logic is not duplicated. */
export interface ChangelogSectionResult {
    section: string | null;
    date: string | null;
    issues: string[];
}

export interface ReleaseRecordResult {
    issues: string[];
    sections: Record<string, string>;
    packageSha256: string | null;
}

export declare function validateTag(tag: string, manifestVersion: string): string[];

export declare function extractChangelogSection(markdown: string, version: string): ChangelogSectionResult;

export declare function parseReleaseRecord(markdown: string): { sections: Record<string, string> };

export declare function validateReleaseRecord(markdown: string, tag: string): ReleaseRecordResult;

export declare function renderReleaseNotes(options: {
    tag: string;
    commit: string;
    runUrl: string;
    packageSha256: string;
    section: string;
    record: string;
}): string;
