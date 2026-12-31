# @quipulo/ui

Shared **React view layer**: task list, board, calendar, matrix, stats, the unified task editor dialog, form controls, and popover logic.

## Design: hosts inject data and actions

This package performs no I/O. Reading, writing, and navigation are supplied through host interfaces:

```txt
views/host.ts       view host interface (what data to read, what actions do)
views/model.ts      kernel row -> ViewTask mapping
views/query.ts      view SQL builders (pure strings, unit-testable)
store/taskStore.ts  single frontend data source: render = derive(base, pending)
```

Optimistic writes go through `taskStore`'s pending overlay; document-side writers publish lightweight intents through `views/localWrites.ts` so open views update immediately and reconcile after SQL catches up. Every view write must use the store (`store.mutate`, `store.create`, or the helpers in `views/taskEditorHost.ts` / `views/rowMenuActions.ts`).

## Layout

| Path | Contents |
| --- | --- |
| `views/` | View components (`TaskList`, `TaskRow`, `Board`, `Calendar`, `Matrix`, `Stats`) plus pure logic (`query`, `model`, `host`, `tree`, `calendar`, `stats`, `txFilter`) |
| `panel/` | Field patching and menus: `panelActions` (single source of field semantics), `panelFormat`, `blockMenu`, `reminderRunner`, `popover` |
| `store/` | `taskStore` |
| `mobile/` | Mobile-only design tokens and pages used by `apps/app` |

## What does not live here

Anything depending on SiYuan host DOM, editor, or dialog APIs stays in `apps/plugin/src/`:

| Host-specific concern | File |
| --- | --- |
| Probing the caret and editor with `.protyle*` selectors | `api/dom.ts` |
| Manipulating menu DOM with `b3-menu` selectors | `ui/blockMenuDom.ts` |
| Using SiYuan's `Setting` dialog API | `ui/settingsDialog.ts` |

The boundary test is whether the code can render without SiYuan editor DOM. Generic dialogs and form controls live in `views/`.

## Dependencies

`@quipulo/core` and `@quipulo/i18n`, plus `react` / `react-dom`. `siyuan` is forbidden; host APIs belong in `apps/`. Enforced by `pnpm check:deps`; test commands are in [CONTRIBUTING.md](../../CONTRIBUTING.md#tests-and-checks).
