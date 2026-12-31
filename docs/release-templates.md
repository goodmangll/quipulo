# Release Templates

Copyable templates for [release-sop.md](release-sop.md). The SOP defines the rules; this file holds the shapes to fill in. Replace `<...>` placeholders and remove sections or categories that do not apply.

## 1. CHANGELOG.md

The root `CHANGELOG.md` is the single source for user-facing release summaries. Add user-visible changes under `[Unreleased]`; at release time move them into a version section and commit before tagging. Use ISO dates (`YYYY-MM-DD`), link version headings to GitHub Releases, omit empty categories, and describe user outcomes rather than commits or internal refactors. Put a compatibility or upgrade notice in a blockquote directly under the version heading.

```markdown
# Changelog

All notable changes to Quipulo are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Quipulo was not publicly released before 0.1.0.

## [Unreleased]

### Added
- User-visible feature.

### Changed
- User-visible behavior change (including pre-1.0 breaking changes).

### Fixed
- User-visible bug fix.

## [0.1.0] - YYYY-MM-DD

> Compatibility: SiYuan >= 3.7.0. No upgrade action required.

### Added
- User-visible feature.

[Unreleased]: https://github.com/goodmangll/quipulo/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/goodmangll/quipulo/releases/tag/v0.1.0
```

Use `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, and `Security` as needed. Do not backfill pre-release history before `0.1.0`.

## 2. GitHub Release body and tag

The tag is `vX.Y.Z`, matching `v` + `apps/plugin/plugin.json` version. Use an annotated tag and a **normal** Release (not draft, not prerelease) titled `vX.Y.Z`. Copy the matching `CHANGELOG.md` version section into the body, then append release verification and known limitations.

```markdown
## Quipulo vX.Y.Z

<!-- Insert the matching CHANGELOG.md version section verbatim. -->

### Release verification
- Commit: `<full-sha>`
- Static gate: [verify.yml run](<url>) — lint, typecheck, `NN files / NNNN tests`, `check:deps`, `check:app`, plugin build
- Integration/device: [run](<url>) or `not required: <reason>`
- Package: `package.zip` SHA-256 `<sha256>`
- Local package smoke: SiYuan `<version>` on `<OS>` — plugin loads, dock opens, create/edit/convert works, calendar/list views load, data persists after restart
- Independent review: `<reviewer/link>` or `unavailable`

### Known limitations
- None known.
```

Create and verify the release only with explicit maintainer approval:

```bash
git tag -a vX.Y.Z -m "Quipulo vX.Y.Z"
git push origin vX.Y.Z
gh release create vX.Y.Z --verify-tag --title "vX.Y.Z" --notes-file release-notes.md package.zip

gh release view vX.Y.Z -R goodmangll/quipulo --json tagName,isDraft,isPrerelease,assets,body
gh release download vX.Y.Z -R goodmangll/quipulo --pattern package.zip
```

Do not use update/overwrite flags (`allowUpdates`, `replacesArtifacts`), delete or move a published tag, or replace an asset. `--verify-tag` aborts if the tag does not exist instead of creating one from the default branch.

## 3. Agent preflight checklist

Use this checklist in the release PR or internal release record; it is not part of `CHANGELOG.md`.

- [ ] All [release-sop.md](release-sop.md) §2 prerequisites are closed; GitHub Immutable Releases is enabled before the first published tag.
- [ ] Working tree is clean; the tag commit SHA equals the verified commit SHA.
- [ ] `apps/plugin/plugin.json` version equals the tag without `v`.
- [ ] `CHANGELOG.md` has a `[X.Y.Z] - YYYY-MM-DD` section and no omitted changes remain under `[Unreleased]`.
- [ ] §4 static gate passed; run URL and test counts are recorded.
- [ ] Integration/device verification is recorded as run or explicitly `not required` with a reason.
- [ ] `package.zip` is built, its contents match §5, and its SHA-256 is recorded.
- [ ] Clean test workspace passed the local package smoke test; SiYuan version, OS, and result are recorded.
- [ ] Known limitations and unverified items are stated.
- [ ] Independent review status is recorded, or `unavailable` is stated.
- [ ] Explicit maintainer approval exists before pushing a tag, creating a Release, or changing the bazaar listing.
