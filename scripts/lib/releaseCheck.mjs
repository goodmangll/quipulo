const TAG_RE = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER_TOKEN_RE = /<(?:\.{3}|version|os|repo|url|sha256|full-sha|from record[^>]*|reviewer\/link|reason|run link and result|x\.y\.z|tag|date|test-counts|64 lowercase hex[^>]*)>/i;
const PLACEHOLDER_WORD_RE = /\b(?:TBD|TODO|FIXME|PLACEHOLDER)\b/i;
const OS_RE = /\b(?:Windows|macOS|Mac OS|Linux|Arch|Ubuntu|Debian|Fedora|Docker|Android|iOS)\b/i;

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validateTag(tag, manifestVersion) {
    const issues = [];
    const match = typeof tag === "string" ? TAG_RE.exec(tag) : null;
    if (!match) {
        issues.push(`tag must be vMAJOR.MINOR.PATCH, got "${String(tag)}"`);
    }
    if (typeof manifestVersion !== "string" || !SEMVER_RE.test(manifestVersion)) {
        issues.push(`plugin.json version must be a plain semantic version, got "${String(manifestVersion)}"`);
    } else if (match && match[1] !== manifestVersion) {
        issues.push(`tag ${tag} does not match plugin.json version ${manifestVersion}`);
    }
    return issues;
}

export function extractChangelogSection(markdown, version) {
    const issues = [];
    if (typeof markdown !== "string") {
        return { section: null, date: null, issues: ["CHANGELOG.md is missing"] };
    }
    if (typeof version !== "string" || !SEMVER_RE.test(version)) {
        return { section: null, date: null, issues: [`invalid version for changelog lookup: "${String(version)}"`] };
    }
    const esc = escapeRegExp(version);
    const headingRe = new RegExp(`^## \\[${esc}\\] - (\\d{4}-\\d{2}-\\d{2})\\s*$`, "gm");
    const matches = [...markdown.matchAll(headingRe)];
    let section = null;
    let date = null;
    if (matches.length === 0) {
        issues.push(`CHANGELOG.md: missing "## [${version}] - YYYY-MM-DD" section`);
    } else {
        if (matches.length > 1) {
            issues.push(`CHANGELOG.md: duplicate "## [${version}]" sections`);
        }
        const match = matches[0];
        date = match[1];
        const parsedDate = new Date(`${date}T00:00:00Z`);
        if (!ISO_DATE_RE.test(date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
            issues.push(`CHANGELOG.md: invalid release date "${date}"`);
        }
        const start = match.index;
        const afterHeading = markdown.slice(start + match[0].length);
        const nextBoundaries = [/^## \[/m.exec(afterHeading), /^\[[^\]]+\]:/m.exec(afterHeading)]
            .filter(found => found !== null)
            .map(found => found.index);
        const end = nextBoundaries.length > 0 ? Math.min(...nextBoundaries) : afterHeading.length;
        section = markdown.slice(start, start + match[0].length + end).trim();
        const body = section.slice(match[0].length).trim();
        if (!body) {
            issues.push(`CHANGELOG.md: section [${version}] is empty`);
        }
        if (PLACEHOLDER_TOKEN_RE.test(body)) {
            issues.push(`CHANGELOG.md: section [${version}] contains an unfilled <...> placeholder`);
        }
    }
    const linkRe = new RegExp(`^\\[${esc}\\]: https://github\\.com/goodmangll/quipulo/releases/tag/v${esc}\\s*$`, "m");
    if (!linkRe.test(markdown)) {
        issues.push(`CHANGELOG.md: missing link reference "[${version}]: https://github.com/goodmangll/quipulo/releases/tag/v${version}"`);
    }
    const unreleasedHeading = /^## \[Unreleased\][ \t]*$/m.exec(markdown);
    if (unreleasedHeading) {
        const afterUnreleased = markdown.slice(unreleasedHeading.index + unreleasedHeading[0].length);
        const nextHeading = /^## \[/m.exec(afterUnreleased);
        const body = (nextHeading ? afterUnreleased.slice(0, nextHeading.index) : afterUnreleased).trim();
        if (body) {
            issues.push("CHANGELOG.md: [Unreleased] must be empty before release; move entries into the version section");
        }
    }
    return { section, date, issues };
}

export function parseReleaseRecord(markdown) {
    const sections = {};
    if (typeof markdown !== "string") {
        return { sections };
    }
    let current = null;
    for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
        const heading = /^## (.*)$/.exec(line);
        if (heading) {
            current = heading[1].trim();
            sections[current] = [];
            continue;
        }
        if (current) {
            sections[current].push(line);
        }
    }
    const output = {};
    for (const [name, lines] of Object.entries(sections)) {
        output[name] = lines.join("\n").trim();
    }
    return { sections: output };
}

export function validateReleaseRecord(markdown, tag) {
    const issues = [];
    if (typeof markdown !== "string" || !markdown.trim()) {
        return { issues: ["release record file is missing or empty"], sections: {}, packageSha256: null };
    }
    const titleRe = new RegExp(`^# Release record ${escapeRegExp(tag)}\\s*$`, "m");
    if (!titleRe.test(markdown)) {
        issues.push(`release record title must be "# Release record ${tag}"`);
    }
    if (PLACEHOLDER_TOKEN_RE.test(markdown)) {
        issues.push("release record contains an unfilled <...> placeholder");
    }
    if (PLACEHOLDER_WORD_RE.test(markdown)) {
        issues.push("release record contains a TBD/TODO/FIXME/PLACEHOLDER marker");
    }
    const shaMatch = /^Package SHA-256:\s*`?([0-9a-f]{64})`?\s*$/m.exec(markdown);
    let packageSha256 = null;
    if (!shaMatch) {
        issues.push("release record: missing \"Package SHA-256: <64 lowercase hex>\" line");
    } else {
        packageSha256 = shaMatch[1];
    }
    const { sections } = parseReleaseRecord(markdown);
    for (const name of ["Local package smoke", "Known limitations", "Independent review"]) {
        if (!(name in sections)) {
            issues.push(`release record: missing "## ${name}" section`);
        } else if (!sections[name]) {
            issues.push(`release record: "## ${name}" must not be empty`);
        }
    }
    for (const name of ["Gate test counts", "Device verification"]) {
        if (name in sections && !sections[name]) {
            issues.push(`release record: "## ${name}" must not be empty when present`);
        }
    }
    const smoke = sections["Local package smoke"] ?? "";
    if (smoke && !/SiYuan/i.test(smoke)) {
        issues.push("release record: \"Local package smoke\" must include the SiYuan version/result");
    }
    if (smoke && !OS_RE.test(smoke)) {
        issues.push("release record: \"Local package smoke\" must include the operating system");
    }
    if (smoke && !/package\.zip/i.test(smoke)) {
        issues.push("release record: \"Local package smoke\" must reference the installed package.zip");
    }
    return { issues, sections, packageSha256 };
}

function inline(text) {
    return text.replace(/\s+/g, " ").trim();
}

export function renderReleaseNotes({ tag, commit, runUrl, packageSha256, section, record }) {
    if (typeof tag !== "string" || !TAG_RE.test(tag)) {
        throw new Error(`invalid release tag: ${String(tag)}`);
    }
    if (typeof commit !== "string" || !/^[0-9a-f]{40}$/i.test(commit)) {
        throw new Error(`invalid commit SHA: ${String(commit)}`);
    }
    if (typeof runUrl !== "string" || !/^https:\/\//.test(runUrl)) {
        throw new Error(`invalid verification run URL: ${String(runUrl)}`);
    }
    if (typeof packageSha256 !== "string" || !/^[0-9a-f]{64}$/i.test(packageSha256)) {
        throw new Error(`invalid package SHA-256: ${String(packageSha256)}`);
    }
    if (typeof section !== "string" || !section.trim()) {
        throw new Error("missing changelog section");
    }
    const { sections } = parseReleaseRecord(record);
    const smoke = sections["Local package smoke"] ?? "";
    const limitations = sections["Known limitations"] ?? "";
    const independent = sections["Independent review"] ?? "";
    if (!smoke || !limitations || !independent) {
        throw new Error("release record is missing a required section");
    }
    const gateCounts = sections["Gate test counts"];
    const device = sections["Device verification"];
    return [
        `## Quipulo ${tag}`,
        "",
        section.trim(),
        "",
        "### Release verification",
        `- Commit: \`${commit}\``,
        `- Static gate: [verify.yml run](${runUrl}) — lint, typecheck, unit tests, plugin build and package validation, check:deps, check:app`,
        ...(gateCounts ? [`- Gate test counts: ${inline(gateCounts)}`] : []),
        `- Integration: green in the same [verify.yml run](${runUrl}) — real-kernel integration tests in a disposable SiYuan sandbox`,
        ...(device ? [`- Device verification: ${inline(device)}`] : []),
        `- Package: \`package.zip\` SHA-256 \`${packageSha256}\``,
        `- Local package smoke: ${inline(smoke)}`,
        `- Independent review: ${inline(independent)}`,
        "",
        "### Known limitations",
        limitations.trim(),
        "",
    ].join("\n");
}
