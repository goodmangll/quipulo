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

## [0.1.0] - YYYY-MM-DD

> Compatibility: SiYuan >= 3.7.0. No upgrade action required.

### Added
- User-visible feature.

[Unreleased]: https://github.com/goodmangll/quipulo/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/goodmangll/quipulo/releases/tag/v0.1.0
```

Use `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, and `Security` as needed. Do not backfill pre-release history before `0.1.0`. Before tagging, `[Unreleased]` must contain no pending entries; update the version date to the actual release day.

## 2. Release record, GitHub Release body, and tag

The tag is `vX.Y.Z`, matching `v` + `apps/plugin/plugin.json` version. Use an annotated tag and a **normal** Release (not draft, not prerelease) titled `vX.Y.Z`. `.github/workflows/release.yml` runs the reusable `verify.yml` gate and integration tests, builds/validates `package.zip`, and generates the Release body from the matching `CHANGELOG.md` section plus `docs/release-records/vX.Y.Z.md`. It refuses to run when the tag/version/changelog mismatch, the record is missing or contains placeholders, or a Release for the tag already exists.

### Release record file

Create `docs/release-records/vX.Y.Z.md` after the clean-workspace local package smoke test, then commit it before pushing the tag:

```markdown
# Release record vX.Y.Z

Package SHA-256: <64 lowercase hex from the smoke-tested package.zip>

## Local package smoke
SiYuan `<version>` on `<OS>` — installed `package.zip` through Marketplace → Downloaded → Install local package; plugin loads without console errors; left dock opens the task tab; create/edit/convert works; calendar/list views load; data persists after restart.

## Gate test counts
Static gate: `<test-counts>`

## Device verification
`not required: <reason>` or `<run link and result>`

## Independent review
`<reviewer/link>` or `unavailable`

## Known limitations
- None known.
```

`release-notes.mjs` validates this record (no template placeholders, `TBD`, `TODO`, or `FIXME`; smoke evidence must mention SiYuan, the OS, and `package.zip`; `Package SHA-256` must be 64 lowercase hex) and `release.yml` fails if that SHA-256 differs from the CI-built `package.zip`. The optional `Gate test counts` and `Device verification` sections are rendered into the Release body when present. It renders:

```markdown
## Quipulo vX.Y.Z

## [X.Y.Z] - YYYY-MM-DD

<!-- matching CHANGELOG.md section -->

### Release verification
- Commit: `<full-sha>`
- Static gate: [verify.yml run](<url>) — lint, typecheck, unit tests, plugin build and package validation, check:deps, check:app
- Gate test counts: <from record>
- Integration: green in the same [verify.yml run](<url>) — real-kernel integration tests in a disposable SiYuan sandbox
- Device verification: <from record, when present>
- Package: `package.zip` SHA-256 `<sha256>`
- Local package smoke: <from record>
- Independent review: <from record>

### Known limitations
<from record>
```

Create and verify the release through the tag-triggered workflow only (after explicit maintainer approval naming the version):

```bash
git tag -a vX.Y.Z -m "Quipulo vX.Y.Z"
git push origin vX.Y.Z

gh run list --workflow release.yml -L 1
gh release view vX.Y.Z -R goodmangll/quipulo --json tagName,isDraft,isPrerelease,assets,body,url
gh release download vX.Y.Z -R goodmangll/quipulo --pattern package.zip
```

Do not use update/overwrite flags (`allowUpdates`, `replacesArtifacts`), delete or move a published tag, or replace an asset. The workflow uses `gh release create --verify-tag` and checks the downloaded asset SHA-256 after publishing; if a Release already exists it aborts. The `preflight` job validates tag/changelog/record before the long verify gate runs, and the release job compares the record's `Package SHA-256` with the tag-built `package.zip` before publishing.

Before pushing the tag, verify the local artifact and record. The package zip uses stored entries and fixed timestamps so the same file contents produce the same SHA-256 across Node versions; `--expected-version` catches version drift:

```bash
pnpm pack:plugin -- --expected-version X.Y.Z
SHA256="$(sha256sum package.zip | awk '{print $1}')"
node scripts/release-notes.mjs --check --tag vX.Y.Z --package-sha256 "$SHA256"
```

If the local build SHA-256 ever differs from CI's, the release workflow aborts instead of publishing an artifact that was not smoke-tested.

## 3. Agent preflight checklist

Use this checklist in the release PR or internal release record; it is not part of `CHANGELOG.md`.

- [ ] All [release-sop.md](release-sop.md) §2 prerequisites are closed; GitHub Immutable Releases is enabled before the first published tag.
- [ ] Working tree is clean; the tag commit SHA equals the verified commit SHA.
- [ ] `apps/plugin/plugin.json` version equals the tag without `v`.
- [ ] `CHANGELOG.md` has a `[X.Y.Z] - YYYY-MM-DD` section dated the release day, a release-tag link, and no pending changes under `[Unreleased]`.
- [ ] §4 static gate passed; run URL and test counts are recorded.
- [ ] Integration/device verification is recorded as run or explicitly `not required` with a reason.
- [ ] `package.zip` is built, its contents match §5, and its SHA-256 is recorded in `docs/release-records/vX.Y.Z.md` and matches the tag-built artifact.
- [ ] Clean test workspace passed the local package smoke test and its result is committed in `docs/release-records/vX.Y.Z.md`; SiYuan version, OS, and result are recorded.
- [ ] Known limitations and unverified items are stated in the record.
- [ ] Independent review status is recorded in the record, or `unavailable` is stated.
- [ ] Explicit maintainer approval exists before pushing a tag, creating a Release, or changing the bazaar listing.
