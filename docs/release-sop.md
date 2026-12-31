# Release Standard Operating Procedure (SOP)

> **Status: active for the 0.1.0 release.** The repository is public with a clean single-root history, Immutable Releases is enabled, and the packaging script, release workflow, `0.1.0` changelog section, and `docs/release-records/v0.1.0.md` are in place. The SiYuan community bazaar listing is submitted after the GitHub Release and reviewed by bazaar maintainers. Nothing in this document authorizes pushing a release tag, publishing a GitHub Release, or submitting to the bazaar without explicit maintainer instruction naming the version.

## Agent contract

- While any item in §2 is open, stop and report the missing prerequisites. Do not create/push a release tag, publish a GitHub Release, or open/change a bazaar listing.
- Publishing a Release and any bazaar submission require explicit maintainer instruction naming the version; automation may only prepare artifacts and run checks.
- Before proposing a release, run the §4 gate on the exact commit and use [local-testing.md](local-testing.md) for isolated verification; never point release checks at production.
- If a required tool, credential, approval, or real-environment check is missing, raise it instead of skipping the step or substituting a weaker check.

## 1 · Scope

This SOP covers the desktop SiYuan plugin distributed through the SiYuan community bazaar. It does not cover the Android app (`apps/app`), which is developed separately and has no public distribution process yet. Packages under `packages/*` are private workspace packages and are never published to npm.

The project has never been released. There is no backward-compatibility or data-migration guarantee; stored-data changes follow [attribute-schema.md](attribute-schema.md).

## 2 · Prerequisites before the first release

All items are blocking; a release is not started while any remains open.

- [x] **Public repository** — privacy/secret audit completed and old personal/history refs purged; repository is public at https://github.com/goodmangll/quipulo with a clean single-root commit history.
- [x] **Immutable releases** — GitHub Immutable Releases is enabled for `goodmangll/quipulo` before the first published tag, so published tags and assets cannot be modified or deleted.
- [x] **Packaging script** — `scripts/pack-plugin.mjs` / `pnpm pack:plugin` builds the plugin, validates the package contract (`scripts/lib/pluginPackage.mjs`), self-checks the zip, and writes root `package.zip`.
- [x] **Publish workflow** — `.github/workflows/release.yml` triggers on `v*` tags, calls `verify.yml` (reusable workflow) for the full gate and integration tests, checks tag/manifest/changelog/release-record consistency, packages and writes notes, and creates a normal immutable GitHub Release without overwriting published tags or assets.
- [x] **Changelog** — `CHANGELOG.md` has the first public section (`[0.1.0] - 2027-01-01`) and release link; update the date to the actual release day before tagging if it changes. Do not backfill pre-release history; every release tag needs a matching section.
- [x] **Release identity** — package name `siyuan-plugin-quipulo` confirmed unoccupied in bazaar `plugins.txt` (checked 2027-01-01); `icon.png` (160×160, ≤64 KiB) and `preview.png` (1024×768, ≤512 KiB) are validated by the packaging script; README release-status wording is updated before tagging (see §4 item 5).

## 3 · Versioning and identity

- **Single source of truth:** `apps/plugin/plugin.json` `version` is the plugin version. Other `package.json` files are not release inputs.
- **Format:** plain semantic version in the manifest (`0.1.0`, no leading `v`); the Git tag is `vX.Y.Z` and must equal `v` + manifest version.
- **Bump rules:**
  - `PATCH` (`0.1.1`): bug fixes, copy/i18n, documentation, and internal changes with no new user-facing behavior or stored-data contract change.
  - `MINOR` (`0.2.0`): backward-compatible features, new views/settings, and — while pre-1.0 — breaking stored-attribute or user-workflow changes. These must be called out in the changelog.
  - `MAJOR` (`1.0.0`+): breaking data contracts or support-policy changes. Raising `minAppVersion` is noted as a compatibility change in the changelog.
- **Immutability:** one version is published once. Never move or reuse a tag, and never replace the `package.zip` attachment of a published release.
- **Changelog:** Follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/): track upcoming changes under `Unreleased`, use `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, and `Security` as needed, use ISO dates and linked version headings, and summarize user-visible outcomes rather than listing commits. Copy the shapes in [release-templates.md](release-templates.md). The GitHub Release notes mirror the matching changelog section and append verification evidence and known limitations.

## 4 · Release gate

A release candidate is ready only when all evidence below exists for the exact commit being tagged.

1. **Static gate:** `verify.yml` gates job is green on the release commit (`lint`, `typecheck`, unit tests, `pnpm pack:plugin` which builds and validates the package, `check:deps`, `check:app`). Locally this is the same commands plus `scripts/link.mjs` if a workspace is configured.
2. **Integration evidence:** `verify.yml` integration job (`QUIPULO_TEST_REQUIRE_KERNEL=1 pnpm test:int` against a disposable SiYuan sandbox) is green on the release commit; locally `pnpm verify:int` must pass with an isolated target. When `apps/app` or shared UI behavior changes, run the Android device workflow (`verify/device`) and refresh the bundle so `check:app` is green.
3. **Artifact:** `pnpm pack:plugin` produces and self-validates `package.zip` against §5; the archive is stored (uncompressed) with fixed timestamps so identical file contents produce the same SHA-256 across Node versions. Record its SHA-256 and confirm `plugin.json` version equals the tag without `v` (the script also enforces `--expected-version`).
4. **Real-environment smoke:** in a clean test SiYuan workspace with sync off (never a production workspace), install the **exact** `package.zip` whose SHA-256 is recorded through **Marketplace → Downloaded → Install local package** — not by copying files or symlinking — then enable, restart, and verify: plugin loads without console errors, the left dock opens the task tab, create/edit/convert a task works, calendar/list views load, and data persists after restart. Write the smoke result, SiYuan version, OS, `Package SHA-256`, gate test counts, device-verification status, known limitations, and independent review status into `docs/release-records/vX.Y.Z.md`. `release.yml` refuses to publish without the record and fails if its `Package SHA-256` differs from the tag-built artifact SHA-256.
5. **Release content:** `CHANGELOG.md` section (dated the actual release day), release notes generated from it plus `docs/release-records/vX.Y.Z.md` using [release-templates.md](release-templates.md), README status/language parity, and marketplace metadata are updated and committed before tagging.

## 5 · Package contract

`package.zip` must have this layout at its root (no extra wrapper directory):

```text
plugin.json
index.js
kernel.js
icon.png
preview.png        (≤512 KiB, 1024×768)
LICENSE
README.md
README.zh_CN.md
screenshots/       (images referenced by the READMEs)
i18n/en_US.json
i18n/zh_CN.json
```

Rules:

- Files come from the verified plugin build and runtime assets only: no `src/`, `tests/`, `node_modules/`, sourcemaps, `.git*`, `.DS_Store`, `__MACOSX`, `*.tmp`, or symlinks.
- Zip entry paths use `/`; `plugin.json` is at the root with exact repository URL `https://github.com/goodmangll/quipulo`, plain semver `version`, declared READMEs present, and `icon.png` ≤64 KiB (PNG/JPEG/WebP/AVIF; SVG is rejected).
- `kernel.js` is required while the plugin declares `kernels` and ships the webhook daemon.
- Relative README images must be included in the package for offline marketplace viewing; the plugin package carries the `screenshots/` directory referenced by both READMEs.

## 6 · Publishing procedure

### 6.1 First marketplace listing (one-time, manual)

1. Confirm all §2 prerequisites are closed and the maintainer has explicitly approved this version and public release.
2. Complete the clean-workspace smoke test and write `docs/release-records/vX.Y.Z.md`; update CHANGELOG date and README status wording; commit those changes. Push the annotated tag `vX.Y.Z`; `.github/workflows/release.yml` runs the reusable verify workflow, builds/validates `package.zip` and checks its SHA-256 against the record, generates release notes from the changelog section + record, and creates a **normal** (not draft, not prerelease) GitHub Release titled `vX.Y.Z` with `package.zip` attached. Verify the workflow run and downloaded asset against [release-templates.md](release-templates.md); never create a second release or replace an existing asset.
3. Fork [siyuan-note/bazaar](https://github.com/siyuan-note/bazaar), add one line `goodmangll/quipulo` to `plugins.txt` in alphabetical order, and open a PR against `main`. Use title `Add goodmangll/quipulo` and complete the PR template (author/authorization confirmation, no infringing content, license permits redistribution — MIT satisfies this). One package per PR.
4. Wait for PR Check and manual review; first-time listings are not auto-merged. After merge, verify the listing appears in a clean SiYuan installation within a few minutes (restart SiYuan if needed), then update README status to reflect that the plugin is listed.
5. Record the listing date, PR link, and first verified marketplace version in the release notes or repository metadata.

### 6.2 Subsequent releases

1. Bump the version according to §3, update `CHANGELOG.md` and any README copy, and pass the §4 gate.
2. Publish a new normal GitHub Release for the new `vX.Y.Z` tag with the new `package.zip` and release notes from [release-templates.md](release-templates.md). **Do not open another bazaar PR** for updates.
3. Watch the bazaar Stage workflow; if the update does not appear, check the open `stage-fail` issues for `goodmangll/quipulo` and the Stage logs. Never reuse a version to retry.

### 6.3 Defective release, rollback, delisting

- A published Release is immutable. For a defect, publish a new higher `PATCH` release as soon as it passes the gate; do not delete or overwrite the old tag or attachment.
- Bazaar has no version rollback. Deprecation/delisting is a separate maintainer action through bazaar's `deprecated.json` or delist process, used for abandoned, unsafe, or replaced packages — not as routine rollback.
- Document data-impact and recovery in the fix release notes; users must be told what changed.

## 7 · Roles and record

- **Release owner:** a maintainer with admin access to `goodmangll/quipulo` and the GitHub account authorized to submit and maintain the bazaar listing. Only the release owner or an explicitly delegated maintainer publishes tags, releases, and bazaar changes.
- **Human gate:** making the repository public, pushing a release tag, publishing a Release, and opening/changing a bazaar listing each require explicit maintainer go-ahead. Automation may prepare artifacts and run checks, never submit to the bazaar or delist the package.
- **Release record:** every Release carries version and tag, commit SHA, `package.zip` SHA-256, links to the successful gate/device runs, the real-environment smoke evidence (SiYuan version + OS), and any known limitations or follow-up risks. Manual evidence lives in `docs/release-records/vX.Y.Z.md`; automated fields and the record are rendered into the Release body by `scripts/release-notes.mjs`. Use the template and preflight checklist in [release-templates.md](release-templates.md).
- **Independent check:** when a second reviewer is available, they verify the release record and artifact contents against this SOP; if not, the release notes must state that independent review was unavailable.
