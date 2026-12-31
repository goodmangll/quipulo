# @quipulo/core

Domain layer for Quipulo: task attributes, dates, priority, repeats, reminders, repeat-task generation, and body-block classification.

## Hard constraints

| Constraint | Enforcement |
| --- | --- |
| **No React** | `scripts/check-deps.mjs` fails on any `react` import |
| **No DOM** | This package's `tsconfig.json` omits the DOM lib; using `document` fails compilation, plus a bundle-text scan |
| **No SiYuan API** | `check-deps.mjs` rejects any `siyuan` import |
| **No Node API** | The same guard rejects `node:*` imports |

This code runs in the SiYuan frontend, the SiYuan kernel's goja runtime (`kernel.js`), and the mobile app, so it cannot depend on any host environment.

## Importing from this package

`packages/*` are not built or published separately; hosts import the source through path aliases:

```ts
import { toDateStr } from "@quipulo/core/model/date";
```

Import subpaths (for example `@quipulo/core/model/date`) rather than a barrel entry point. Subpaths match the source file structure, avoid moving-time import drift, and prevent barrel-related cycles and name collisions.

## Testing

The repository-wide test and check commands live in [CONTRIBUTING.md](../../CONTRIBUTING.md#tests-and-checks). `pnpm typecheck:core` checks this package without the DOM lib as the zero-DOM proof.
