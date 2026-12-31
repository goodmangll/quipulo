import { readFileSync } from "node:fs";
import antfu from "@antfu/eslint-config";

/**
 * Quipulo's ESLint config — uses the **strict mode** (typed linting) of `@antfu/eslint-config`.
 *
 * In one sentence: **treat antfu config as a validator, not a formatter**.
 *
 * - Keep the full rule set (including the type-aware layer, see below); that is what this PR wants.
 * - Keep existing repo formatting conventions (4 spaces / double quotes / semicolons / hand-formatted JSX),
 *   because antfu's default formatting rewrites all 25k lines (just indentation+quotes+semicolons
 *   produced 31k diagnostics in testing), burying real strictness warnings and conflicting with in-flight branches.
 * - 4 autofixes were measured to **break code / never converge**; disable each one with the reason noted (see below).
 *
 * To switch back to antfu's default formatting: remove the `stylistic` block and the formatting exceptions
 * in the second section, then run `pnpm lint:fix`.
 *
 * `projectService.defaultProject`: **must have a value** (antfu uses it to decide whether typed linting is on),
 * but it only serves as a fallback for files not claimed by any tsconfig; normally it is unused.
 */
const defaultProject = "tsconfig.json";

/**
 * The react version declared by a package (strip `^`/`~`).
 *
 * Read it **fresh** when pinning versions below instead of hardcoding numbers: hardcoded versions silently
 * go stale on dependency upgrades, and the result is "rules evaluated against the wrong React version"
 * with no visible error (the repo hit this once, see below).
 */
function reactVersionOf(pkg) {
    const p = JSON.parse(readFileSync(new URL(`./${pkg}/package.json`, import.meta.url), "utf8"));
    return String(p.dependencies?.react ?? "").replace(/^[\^~]/, "");
}

export default antfu(
    {
        // ★ Core of strict mode: typed linting — the strictest layer of antfu config.
        //   Only when enabled do rules like ts/no-floating-promises, ts/no-unsafe-*,
        //   ts/strict-boolean-expressions, ts/switch-exhaustiveness-check run;
        //   they need type information to decide (this repo found 218 real issues with them).
        typescript: {
            // Must be a **single path string**: an array is passed verbatim into `projectService.defaultProject`,
            // and TypeScript reports TS5012 (The "path" argument must be of type string).
            tsconfigPath: defaultProject,
        },
        // Both React 18 (apps/plugin, packages/ui) and React 19 (apps/app) must pass
        react: true,
        // Internal packages follow library rules (enables ts/explicit-function-return-type)
        type: "lib",
        // Formatting: keep existing repo conventions
        stylistic: {
            indent: 4,
            quotes: "double",
            semi: true,
            braceStyle: "1tbs",
            // ★ Leave all JSX formatting to the repo's existing style.
            //   Measured: antfu's default JSX formatting rules (jsx-first-prop-new-line /
            //   jsx-max-props-per-line / jsx-indent-props / jsx-closing-bracket-location)
            //   fight each other on multiline JSX inside call arguments; autofix pushes the element
            //   name to column 0 and **never converges** (keeps reporting errors) — that broke
            //   `canvas(o, (<P … />))` in apps/app/src/icons.tsx.
            //   Also, `jsx-one-expression-per-line` autofix **silently changes rendered output**:
            //   splitting `<span>Selected {n} items</span>` onto separate lines does not restore the
            //   space before the expression as `{" "}`, turning "Selected 2 items" into "Selected2 items"
            //   (CalendarViews.test.tsx actually caught this).
            jsx: false,
        },
        // Output directories / machine-local directories are not linted
        ignores: [
            "dist/**",
            ".local/**",
            ".agents/**",
            ".pi/**",
            "apps/app/android/**",
            "apps/app/.expo/**",
        ],
    },

    // ── Exception 0: React versions must be **pinned per package** ───────────
    // `@eslint-react` defaults to `version: "detect"`: it guesses the React version.
    // This repo is a **dual React version** monorepo — React 18 (`apps/plugin`, `packages/ui`)
    // and React 19 (`apps/app`; see pnpm-workspace.yaml for why it is excluded).
    // Letting the plugin guess does not just misjudge one rule: **the same file gets different
    // results in different worktrees**. Measured: `packages/ui/src/views/TaskEditorDialog.tsx`
    // (React 18, where `forwardRef` is required) was flagged `react/no-forward-ref` (React 19
    // judgment) in the main worktree, but **not flagged** in another worktree with identical
    // dependencies and file contents — `pnpm lint` flipped red/green depending on the worktree,
    // making the gate untrustworthy. Pinning makes the same file behave the same everywhere.
    {
        files: ["apps/plugin/**", "packages/ui/**"],
        settings: { "react-x": { version: reactVersionOf("packages/ui") } },
    },
    {
        files: ["apps/app/**"],
        settings: { "react-x": { version: reactVersionOf("apps/app") } },
    },

    // ── Exception 1: Formatting ──────────────────────────────────────────────
    // Each item is a conflict between antfu's formatting preference and existing repo style,
    // not a lint problem. This disables formatting, not validation.
    {
        rules: {
            // Compact guards / inline arrow bodies: `if (!x) return null`,
            // `() => { setBusy(true); await run(); }` are used heavily in this repo (131 places).
            // antfu defaults to one statement per line, splitting them all for no benefit.
            "style/max-statements-per-line": "off",
            "antfu/if-newline": "off",
            "antfu/curly": "off",
            "antfu/top-level-function": "off",
            // Nested ternaries + JSX: the repo uses the classic `? ( / ) : (` layout (App.tsx's
            // conditional render chain). antfu's formatting changes it to hanging `?` lines and
            // adds two levels of JSX indentation, hurting readability.
            "style/multiline-ternary": "off",
            // `antfu/consistent-list-newline` requires a list to be all-newline or all-inline.
            // The repo often writes `canvas(o, (\n  <P … />\n))` — short outer call, multiline inner JSX —
            // and its autofix collapses the inner JSX back onto one `canvas(o, (<P` line, again making
            // readable code unreadable.
            "antfu/consistent-list-newline": "off",
            // Note `ts/method-signature-style` keeps antfu's default (`property`): it is **not pure formatting** —
            // method signature params are bivariant, property signatures contravariant; changing some places
            // breaks assignability (`HostDeps.eventBus` vs SiYuan SDK's `EventBus`), which is exempted locally
            // in source with the reason documented.
            // `react-refresh/only-export-components`: the repo intentionally puts a component + related
            // helper in one file (TaskChip with timeOf, QuickAddInput with previewChips, icons.tsx icon table…).
            // It governs whether dev HMR can hot-update one module — violating it falls back to a full reload,
            // not a correctness issue; splitting 4 files for it would restructure code for a tool.
            "react-refresh/only-export-components": "off",
        },
    },

    // `ts/explicit-function-return-type` (from `type: "lib"`) still applies to `.ts` —
    // the domain layer/clients already annotate every function return type; only 6 were missing and are fixed.
    // In `.tsx` it demands `: ReactNode` on every React component: JSX infers component return types
    // precisely and stably, so annotations only add noise (67 places). Disable it for TSX only.
    {
        files: ["**/*.tsx"],
        rules: { "ts/explicit-function-return-type": "off" },
    },

    // ── Exception 2: One type-aware rule conflicting with the repo's data contract ──
    // `ts/strict-boolean-expressions` (antfu default `{allowNullableBoolean, allowNullableObject}`)
    // requires `if (s)` / `s ? a : b` (`s: string | null`) to be written `s != null && s !== ""` —
    // 171 places in the repo, almost all ternary has-value/has-no-value branches.
    //
    // Here **an empty string means "absent"**, not an implicit bug but contract semantics: deleting a
    // SiYuan attribute writes an empty string (see docs/attribute-schema.md and "T2 absent → write empty string (= delete attribute)"
    // in `packages/core/tests`). So allow truthiness checks on nullable strings/numbers; the rest
    // (always-truthy objects, any, non-boolean) **stay blocked** — they caught 34 real issues this round
    // (dead branches, `unknown` used directly as a condition, etc.), see the PR notes.
    {
        // Only apply to files with type information: code blocks in markdown are virtual files
        // without a program; a global override would wipe antfu's exemption for them
        // (it would report "requires type information").
        files: ["**/*.?([cm])ts", "**/*.?([cm])tsx"],
        ignores: ["**/*.md/**"],
        rules: {
            "ts/strict-boolean-expressions": ["error", {
                allowNullableBoolean: true,
                allowNullableObject: true,
                allowNullableString: true,
                allowNullableNumber: true,
            }],
        },
    },

    // ── Exception 3: autofixes that corrupt information / change behavior ────
    {
        rules: {
            // `T18`, `D1`, `F2` in test titles are **case IDs**;
            // this rule's autofix lowercases them to `t18`, `d1` — changing the IDs themselves (658 places).
            "test/prefer-lowercase-title": "off",
            // `packages/core/src/notify/format.ts` uses an **ideographic space U+3000** to separate
            // notification text (`⏰ 12:00<U+3000>title<U+3000>[priority high]`); intentional formatting,
            // not a typo — allow irregular whitespace in template literals, still flag string literals.
            // (Those three are the only irregular whitespace in the repo.)
            "no-irregular-whitespace": ["error", { skipTemplates: true }],
        },
    },

    // `jsonc/sort-keys` (used by antfu's sortPackageJson / sortTsconfig) only reorders **keys**:
    // measured on the repo's 10 JSON files, 9 content-identical and only key order changed
    // (`tsconfig.json`'s `paths` moved before `strict`, `package.json`'s `type` before `version`…).
    // These files already group semantically related keys (e.g. `noEmit` right next to the comment
    // explaining why it is required), so this sorting is pure churn — omitting it affects no other rules.
    {
        files: ["**/package.json", "**/[jt]sconfig.json", "**/[jt]sconfig.*.json"],
        rules: { "jsonc/sort-keys": "off" },
    },

    // ── Exception 4: by file/language ────────────────────────────────────────
    // A core value of integration tests is **printing which kernel was actually hit and why tests
    // were skipped** to the console (see README: whole groups skip and print the actual target when
    // unreachable). These outputs are not leftover debugging.
    {
        files: ["tests/**"],
        rules: { "no-console": "off" },
    },
    // antfu passes `stylistic.indent` through to jsonc / yaml / toml indent rules.
    // The repo's JSON resource files (package.json / plugin.json / tsconfig.json…) have always used
    // 2 spaces, independent of TS's 4 spaces — set per language so neither side suffers.
    {
        files: ["**/*.json", "**/*.jsonc", "**/*.json5"],
        rules: { "jsonc/indent": ["error", 2] },
    },
    // Under `indent: 4`, `yaml/indent` demands three spaces after `-` (measured `    -   a`),
    // not the standard `    - a`; its autofix rewrites `  - a` into that odd shape,
    // and on `    - a` it is a **non-converging no-op** (keeps reporting but changes nothing).
    // This is a side effect of passing `stylistic.indent` to YAML, not a code problem —
    // the repo has only one YAML file, `pnpm-workspace.yaml`; keep standard 4-space indentation
    // and disable this pure-formatting rule.
    {
        files: ["**/*.yaml", "**/*.yml"],
        rules: { "yaml/indent": "off" },
    },
    // antfu's pnpm integration appends three pnpm 10 **security settings** to pnpm-workspace.yaml
    // (`shellEmulator: true` / `trustPolicy: no-downgrade` /
    //   `minimumReleaseAgeExcludePrune: true`). They change actual `pnpm install` behavior —
    // an engineering decision, not formatting — so do not bundle them into "add linting".
    // Enable them in a separate PR.
    {
        rules: { "pnpm/yaml-enforce-settings": "off" },
    },
);
