# Contributing

Thanks for helping improve Quipulo. This guide covers development setup, architecture, tests, and the pull request workflow. Project overview, prerequisites, and the local configuration example live in [README.md](README.md).

## Setup

Follow [README Quick Start](README.md#quick-start) to install workspace dependencies, then configure the SiYuan target as described in [Local testing](docs/local-testing.md#siyuan-target).

If you work on the Android app or run the root lint/typecheck commands, also install its separate dependencies:

```bash
(cd apps/app && npm install)
```

`apps/app` is intentionally excluded from the pnpm workspace because it uses React 19 while the plugin and `packages/ui` use React 18. Root lint and typecheck need its `node_modules` to resolve React Native types.

## Repository layout

```txt
packages/
├─ core/            Domain logic: attributes, dates, priority, repeats, reminders, body blocks
├─ i18n/            Message catalog, locale normalization, interpolation, date/plural formatting
├─ siyuan-client/   SiYuan HTTP client: attributes, SQL, documents, assets
└─ ui/              Shared React UI: views, task editor dialog, form controls, store, reminder runner
apps/
├─ plugin/          SiYuan plugin host: Vite builds index.js and kernel.js
└─ app/             Expo + React Native Android app
tests/              Repository-level guards, script tests, and kernel integration tests
scripts/            Build/link, dependency checks, CI kernel, device self-test scripts
docs/               Attribute schema, UI/UX guidelines, brand guidelines, development environment conventions
```

Dependency direction, package policies, kernel bundle constraints, and aliases are enforced by `pnpm check:deps`:

- `@quipulo/i18n` has no internal dependencies; `@quipulo/core` may use it; `@quipulo/siyuan-client` and `@quipulo/ui` may use both; `apps/*` are assembly layers.
- `@quipulo/core` and `@quipulo/i18n` stay host-free (no DOM or SiYuan); `@quipulo/siyuan-client` injects transport and never imports UI.
- `@quipulo/ui` performs no I/O; hosts inject data through interfaces.

See the package READMEs for details.

## Local plugin development

Follow [Local testing](docs/local-testing.md#siyuan-target) for target setup. Additional plugin commands:

```bash
pnpm dev            # Watch-build the plugin
pnpm link           # Copy the current build into the SiYuan workspace
```

`scripts/link.mjs` creates a real directory under `<workspace>/data/plugins/siyuan-plugin-quipulo`; SiYuan does not load symlinked plugin directories.

For isolated work in a linked feature worktree, target resolution, the sandbox lifecycle, and test setup are in [Local testing](docs/local-testing.md).

## Tests and checks

```bash
pnpm lint           # ESLint (--max-warnings 0, type-aware)
pnpm typecheck      # All TypeScript projects, including the DOM-free core check
pnpm test           # Unit tests (excludes tests/integration)
pnpm test:int       # Integration tests against a real SiYuan kernel
pnpm check:deps     # Dependency direction, package policies, kernel bundle constraints, aliases
pnpm check:app      # Android bundle freshness, duplicate semantics, release manifest checks
pnpm verify         # full local gate: lint + typecheck + test + plugin build + link + check:deps + check:app
pnpm app:apk        # Build an Android release APK
pnpm app:selftest   # Build, install, and run Maestro flows on an emulator
pnpm sandbox        # Manage per-worktree SiYuan sandboxes (see docs/local-testing.md)
```

Integration tests require a disposable kernel target; `pnpm verify:int` sets `QUIPULO_TEST_REQUIRE_KERNEL=1` so a missing/unreachable kernel fails instead of skipping. Never point `pnpm test:int` at a production workspace. In a linked feature worktree use its sandbox (`pnpm sandbox create`, `pnpm sandbox test NAME`, `pnpm sandbox destroy NAME`); CI runs `pnpm test:int` in the `verify.yml` integration job. Full workflow: [Local testing](docs/local-testing.md#integration-tests).

## Coding guidelines

- Follow the repository ESLint configuration; do not disable rules without a written reason.
- Desktop UI and copy follow [docs/ui-ux-guidelines.md](docs/ui-ux-guidelines.md): theme tokens only, no hard-coded values, and no native `window.confirm`.
- Task attributes follow [docs/attribute-schema.md](docs/attribute-schema.md). Quipulo is pre-release with no backward-compatibility guarantee; change `ATTR`, the matching tests, and the schema document together.
- Keep `packages/i18n/src/locales/{en_US,zh_CN}.json` in sync and run `node scripts/sync-i18n.mjs` after changing UI copy.
- Keep the kernel bundle (`apps/plugin/src/kernel.ts`) free of DOM and `Intl` usage.
- Optimistic writes wait with `setAttrsAndWait` and use the store's pending overlay; do not block UI visibility on SQL index latency.
- Target resolution, sandbox, emulator, and Maestro conventions are in [docs/local-testing.md](docs/local-testing.md). Never share one sandbox between worktrees.

## Submitting changes

Run the relevant checks, update docs and tests when behavior changes, follow the [Code of Conduct](CODE_OF_CONDUCT.md), and describe what changed and how it was verified in the pull request.

CI runs `verify.yml` on every push/PR; optional Android E2E (`device.yml`) runs when labeled `verify/device` or triggered manually.

## License

By contributing, you agree that your contributions are licensed under the MIT License (see [LICENSE](LICENSE)).
