import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
    extractChangelogSection,
    parseReleaseRecord,
    renderReleaseNotes,
    validateReleaseRecord,
    validateTag,
} from "../../scripts/lib/releaseCheck.mjs";

const CHANGELOG = `# Changelog

## [Unreleased]

## [0.1.0] - 2027-01-01

> Compatibility: SiYuan >= 3.7.0. No upgrade action required.

### Added
- Initial release.

[Unreleased]: https://github.com/goodmangll/quipulo/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/goodmangll/quipulo/releases/tag/v0.1.0
`;

const PACKAGE_SHA = "c".repeat(64);
const RECORD = `# Release record v0.1.0

Package SHA-256: ${PACKAGE_SHA}

## Local package smoke
SiYuan 3.9.1 on Arch Linux — installed package.zip through Marketplace → Downloaded → Install local package; plugin loads, dock opens, create/edit/convert works, views load, data persists after restart.

## Independent review
Reviewer checked artifact layout and release record; no blocking findings.

## Known limitations
- None known.
`;

function recordWith(overrides: Partial<Record<string, string | null>> = {}): string {
    const lines = ["# Release record v0.1.0", ""];
    if (overrides.sha !== null) {
        lines.push(`Package SHA-256: ${overrides.sha ?? PACKAGE_SHA}`, "");
    }
    lines.push(
        "## Local package smoke",
        overrides.smoke ?? "SiYuan 3.9.1 on Arch Linux — package.zip installed and verified.",
        "",
        "## Independent review",
        overrides.review ?? "Reviewer passed.",
        "",
        "## Known limitations",
        overrides.limitations ?? "- None known.",
    );
    if (overrides.gateCounts) {
        lines.push("", "## Gate test counts", overrides.gateCounts);
    }
    if (overrides.device) {
        lines.push("", "## Device verification", overrides.device);
    }
    return lines.join("\n");
}

describe("release tag and version", () => {
    it("accepts a matching vX.Y.Z tag", () => {
        expect(validateTag("v0.1.0", "0.1.0")).toEqual([]);
    });

    it("rejects mismatched, unprefixed, and non-plain versions", () => {
        expect(validateTag("v0.2.0", "0.1.0").join("\n")).toContain("does not match plugin.json version 0.1.0");
        expect(validateTag("0.1.0", "0.1.0").join("\n")).toContain("tag must be vMAJOR.MINOR.PATCH");
        expect(validateTag("v0.1.0", "v0.1.0").join("\n")).toContain("plugin.json version must be a plain semantic version");
    });
});

describe("changelog release section", () => {
    it("extracts the dated section and link reference for the version", () => {
        const result = extractChangelogSection(CHANGELOG, "0.1.0");
        expect(result.issues).toEqual([]);
        expect(result.date).toBe("2027-01-01");
        expect(result.section).toContain("## [0.1.0] - 2027-01-01");
        expect(result.section).toContain("- Initial release.");
        expect(result.section).not.toContain("[Unreleased]");
    });

    it("rejects missing section, missing link, non-empty Unreleased, and empty sections", () => {
        const missing = extractChangelogSection("# Changelog\n", "0.1.0");
        expect(missing.section).toBeNull();
        expect(missing.issues.join("\n")).toContain("missing \"## [0.1.0] - YYYY-MM-DD\" section");
        expect(missing.issues.join("\n")).toContain("missing link reference");

        const unreleased = extractChangelogSection(CHANGELOG.replace("## [Unreleased]\n", "## [Unreleased]\n\n### Added\n- Pending.\n"), "0.1.0");
        expect(unreleased.issues.join("\n")).toContain("[Unreleased] must be empty");

        const empty = extractChangelogSection(CHANGELOG.replace("> Compatibility: SiYuan >= 3.7.0. No upgrade action required.\n\n### Added\n- Initial release.\n", ""), "0.1.0");
        expect(empty.issues.join("\n")).toContain("is empty");

        const duplicate = extractChangelogSection(CHANGELOG.replace("## [Unreleased]", "## [0.1.0] - 2027-01-02\n\n- Duplicate.\n\n## [Unreleased]"), "0.1.0");
        expect(duplicate.issues.join("\n")).toContain("duplicate");
    });
});

describe("release record and notes", () => {
    it("parses sections and validates required smoke evidence and package SHA", () => {
        const result = validateReleaseRecord(RECORD, "v0.1.0");
        expect(result.issues).toEqual([]);
        expect(result.packageSha256).toBe(PACKAGE_SHA);
        expect(parseReleaseRecord(RECORD).sections["Known limitations"]).toBe("- None known.");
        expect(validateReleaseRecord(recordWith({ smoke: "Installed package.zip in SiYuan 3.9.1 on Windows 11." }), "v0.1.0").issues).toEqual([]);
        // Narrow placeholder pattern must not reject real HTML-like text or version comparisons.
        expect(validateReleaseRecord(recordWith({ smoke: "SiYuan 3.9.1 on Linux <kbd>Ctrl</kbd> — package.zip installed; SiYuan > 3.7." }), "v0.1.0").issues).toEqual([]);
    });

    it("rejects placeholders, wrong titles, empty sections, missing SHA/OS, and smoke without evidence", () => {
        expect(validateReleaseRecord(recordWith({ smoke: "SiYuan <version> package.zip" }), "v0.1.0").issues.join("\n")).toContain("unfilled <...>");
        expect(validateReleaseRecord(recordWith({ review: "TODO" }), "v0.1.0").issues.join("\n")).toContain("TBD/TODO");
        expect(validateReleaseRecord("# Release record v0.2.0\n", "v0.1.0").issues.join("\n")).toContain("title must be");
        expect(validateReleaseRecord(recordWith({ smoke: "Installed package.zip." }), "v0.1.0").issues.join("\n")).toContain("SiYuan version/result");
        expect(validateReleaseRecord(recordWith({ smoke: "SiYuan 3.9.1 on Linux smoke passed." }), "v0.1.0").issues.join("\n")).toContain("package.zip");
        expect(validateReleaseRecord(recordWith({ smoke: "SiYuan 3.9.1 — package.zip installed." }), "v0.1.0").issues.join("\n")).toContain("operating system");
        expect(validateReleaseRecord(recordWith({ review: "   " }), "v0.1.0").issues.join("\n")).toContain("must not be empty");
        expect(validateReleaseRecord(recordWith({ sha: null }), "v0.1.0").issues.join("\n")).toContain("missing \"Package SHA-256");
        expect(validateReleaseRecord(recordWith({ sha: "abc" }), "v0.1.0").issues.join("\n")).toContain("missing \"Package SHA-256");
        expect(validateReleaseRecord(recordWith({ device: "<run link and result>" }), "v0.1.0").issues.join("\n")).toContain("unfilled <...>");
        expect(validateReleaseRecord(recordWith({ gateCounts: "Static gate: \"<test-counts>\"" }), "v0.1.0").issues.join("\n")).toContain("unfilled <...>");
    });

    it("renders notes with changelog, verification, and record evidence", () => {
        const commit = "0123456789abcdef0123456789abcdef01234567";
        const sha256 = "a".repeat(64);
        const notes = renderReleaseNotes({
            tag: "v0.1.0",
            commit,
            runUrl: "https://github.com/goodmangll/quipulo/actions/runs/123",
            packageSha256: sha256,
            section: "## [0.1.0] - 2027-01-01\n\n### Added\n- Initial release.",
            record: RECORD,
        });
        expect(notes).toContain("## Quipulo v0.1.0");
        expect(notes).toContain("## [0.1.0] - 2027-01-01");
        expect(notes).toContain(`- Commit: \`${commit}\``);
        expect(notes).toContain("https://github.com/goodmangll/quipulo/actions/runs/123");
        expect(notes).toContain(`SHA-256 \`${sha256}\``);
        expect(notes).toContain("Local package smoke: SiYuan 3.9.1 on Arch Linux");
        expect(notes).toContain("Independent review: Reviewer checked");
        expect(notes).toContain("### Known limitations\n- None known.");
    });

    it("renders optional gate test counts and device verification when present", () => {
        const notes = renderReleaseNotes({
            tag: "v0.1.0",
            commit: "0123456789abcdef0123456789abcdef01234567",
            runUrl: "https://github.com/goodmangll/quipulo/actions/runs/123",
            packageSha256: PACKAGE_SHA,
            section: "## [0.1.0] - 2027-01-01\n\n- Initial release.",
            record: recordWith({ gateCounts: "106 files / 1399 tests", device: "not required: desktop plugin release" }),
        });
        expect(notes).toContain("- Gate test counts: 106 files / 1399 tests");
        expect(notes).toContain("- Device verification: not required: desktop plugin release");
    });

    it("CLI --check validates metadata and detects a package SHA mismatch", () => {
        const dir = mkdtempSync(join(tmpdir(), "quipulo-release-check-"));
        try {
            const recordFile = join(dir, "record.md");
            writeFileSync(recordFile, RECORD);
            const script = resolve("scripts/release-notes.mjs");
            const ok = spawnSync(process.execPath, [script, "--check", "--tag", "v0.1.0", "--record", recordFile, "--package-sha256", PACKAGE_SHA], { encoding: "utf8" });
            expect(ok.status).toBe(0);
            expect(ok.stdout).toContain("Release metadata valid for v0.1.0");
            const mismatch = spawnSync(process.execPath, [script, "--check", "--tag", "v0.1.0", "--record", recordFile, "--package-sha256", "d".repeat(64)], { encoding: "utf8" });
            expect(mismatch.status).toBe(1);
            expect(mismatch.stderr).toContain("does not match package.zip SHA-256");
            const preflight = spawnSync(process.execPath, [script, "--check", "--tag", "v0.1.0", "--record", recordFile], { encoding: "utf8" });
            expect(preflight.status).toBe(0);
            const missing = spawnSync(process.execPath, [script, "--check", "--tag", "v0.1.0", "--record", join(dir, "missing.md")], { encoding: "utf8" });
            expect(missing.status).toBe(1);
            expect(missing.stderr).toContain("release record not found");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("rejects invalid render inputs", () => {
        const base = {
            tag: "v0.1.0",
            commit: "a".repeat(40),
            runUrl: "https://github.com/goodmangll/quipulo/actions/runs/1",
            packageSha256: "b".repeat(64),
            section: "section",
            record: RECORD,
        };
        expect(() => renderReleaseNotes({ ...base, tag: "0.1.0" })).toThrow(/invalid release tag/);
        expect(() => renderReleaseNotes({ ...base, commit: "abc" })).toThrow(/invalid commit/);
        expect(() => renderReleaseNotes({ ...base, packageSha256: "xyz" })).toThrow(/invalid package SHA-256/);
        expect(() => renderReleaseNotes({ ...base, record: "" })).toThrow(/missing a required section/);
    });
});
