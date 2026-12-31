# UI / UX Guidelines (Desktop)

> Design conventions for the desktop plugin: **colors follow the SiYuan theme; layout follows flat document-style surface hierarchy**.
> Read this before adding components or changing styles; guard tests live in `packages/ui/tests/theme/`.
>
> Scope: `packages/ui/src/views`, `packages/ui/src/panel` (desktop plugin).
> The mobile app is a separate system (`packages/ui/src/mobile/theme.ts`: brand red + neutral gray), does not follow the SiYuan theme, and is out of scope here.

---

## 1 · Two bottom lines

1. **Colors are derived only from theme variables, no hardcoded hex**
   - Base colors: background / surface / hover / border / primary / error use `--b3-theme-*`, `--b3-border-color`, `--b3-list-hover`, or `surface` in `tokens.ts`.
   - Semantic colors (priority / overdue / holidays / charts): mapped by `themeCss.ts` to SiYuan semantic variables, see §2.2.
   - When theme plugins change colors or switch light/dark, components need no `data-theme-mode` branch (the only light/dark branch is in `THEME_DARK_DEFINITIONS`, which only controls surface hierarchy direction).
2. **Font sizes / radii / spacing come only from tokens, no CSS literals**
   - Font size follows SiYuan's editor font size `--b3-font-size-editor` (default 16px); radii follow `--b3-border-radius*`.
   - Spacing does not follow the theme: `space` is the plugin's own density scale.
   - Enforced by `packages/ui/tests/theme/tokens.test.ts`: `fontSize: 12`, `borderRadius: 6`, `padding: 8`, `#fff`, `rgba(...)` appearing in `src` outside token definition files fail immediately.

---

## 2 · Token system

All defined in `packages/ui/src/theme/tokens.ts` (JS entry point) and `themeCss.ts` (theme variable derivation).

### 2.1 Surfaces, borders, shadows

| Token | Use | Actual value |
|---|---|---|
| `surface.column` | Sidebar, board/quadrant column background | Light = `--b3-theme-surface` (gray); dark = mix of background and surface (dark column) |
| `surface.card` | Card, popover, dialog content background | Light = `--b3-theme-background` (white); dark = `--b3-theme-surface` (bright card) |
| `surface.cardBorder` | All thin dividers, card borders, grid lines | 9% `--b3-theme-on-background` blend |
| `surface.cardShadow` | Static card / selected-state shadow | `none` (overlays use `surface.popoverShadow`) |
| `surface.popoverShadow` | Menu / dropdown / settings overlay shadow | `0 8px 24px rgba(0,0,0,.12)` |
| `surface.chipNeutralBg` | Neutral chip / secondary background | `on-background` 7% mixed into card background |
| `surface.chipDangerBg` | Overdue chip background | Semantic error 12% mixed into card background |
| `surface.drop` | Drop-target column background on drag hover | Primary 12% mixed into column background |

**Why surfaces change by mode**: SiYuan's surface is darker than the background in light mode but lighter in dark mode; surface tokens invert so cards always read as brighter than columns.

### 2.2 Semantic colors

`themeCss.ts` maps semantics that SiYuan lacks onto existing theme semantic colors:

| Plugin semantic | SiYuan source | Variable |
|---|---|---|
| Danger / high priority | `--b3-theme-error` (fallback `--b3-card-error-color`) | `--quipulo-danger` / `--quipulo-pri-high` |
| Medium priority / adjusted workday | `--b3-theme-warning` (fallback `--b3-card-warning-color` when missing) | `--quipulo-pri-med` |
| Low priority / created chart / link text | `--b3-theme-primary` | `--quipulo-pri-low` / `--quipulo-chart-created` |
| Completed chart | `--b3-theme-success` (fallback `--b3-card-success-color`) | `--quipulo-chart-done` |
| Holiday off-day / make-up workday | error / warning text tier | `--quipulo-holiday-off` / `--quipulo-holiday-work` |

Rules:

- **Fill** (color bars / chart bars) = 75% semantic color + 25% `--b3-theme-on-background`
- **Text** = 55% semantic color + 45% `--b3-theme-on-background`
- The same formula adapts automatically to light/dark via `on-background` (pressing darker in light mode, lighter in dark mode), **no two hardcoded color sets**.
- Contrast gate: text ≥ 4.5:1, fill ≥ 3:1, text on tinted chip / column tint ≥ 4.5:1 (measured against daylight / midnight palettes).
- Third-party themes are not guaranteed for contrast: low-contrast themes will make the plugin fade too; this is an explicit trade-off of following the theme.

### 2.3 Font sizes, radii, spacing

```txt
font.micro / small / base / title  = calc(var(--b3-font-size-editor, 16px) * ratio) // default 12 / 14 / 15 / 16
radius.xs / sm / md / lg / xl / pill  = derived from --b3-border-radius(-s/-b)      // pill fixed 999px
space.hair / xs / sm / md / lg / xl / xxl  = 2 / 4 / 6 / 8 / 12 / 16 / 24 px  // does not follow theme
muted.normal  = 0.75                                                           // the only secondary text opacity
```

- Font scaling still preserves hierarchy: `title` > `base` > `small` > `micro`.
- Cards / board columns / popovers use `radius.xl` (default 12px); inline chips / field pills use `radius.sm`; pill buttons use `radius.pill`.
- **Do not use container `opacity` for secondary hierarchy**: it also fades inner red/colored chips; secondary text uniformly uses `muted.color` (SiYuan `--b3-theme-on-surface` variable), opacity only for whole-block disabled/completed states.
- **Line height and shadows**: line height uses only `leading.none/tight/normal/relaxed/loose`; static cards/selected states have no shadow (`surface.cardShadow = none`), shadows only for overlays/dialogs.
- No font family set: keep inheriting SiYuan/user font settings; the flat document feel comes from weight, size, line height and spacing, not from locking fonts.

---

## 3 · Component patterns

| Scenario | Convention |
|---|---|
| Card | `background: surface.card`, `border: 1px solid surface.cardBorder`, `borderRadius: radius.xl`, `boxShadow: surface.cardShadow`; padding starts at `space.lg` |
| Board / quadrant columns, sidebar | Background uses `surface.column` or `columnTint`, radius `radius.xl`, no heavy border; column header = small dot + tinted pill + count |
| Left navigation | Mounted on SiYuan's left dock (`addDock`'s `LeftTop`), no second permanent navigation column inside the Tab; panel content is a button list, selected state `chipNeutralBg` + `cardBorder`, clicking a view activates/opens the corresponding Tab |
| Priority grouping | Column background uses `columnTint[priority]` (error / warning / primary 10% mixed into column background); list grouping uses neutral columns throughout |
| Metadata chip | `priorityBg[p]` + `priorityText[p]`; overdue uses `surface.chipDangerBg` + `color.dangerText`; normal date/list uses `surface.chipNeutralBg` |
| Popover / menu | `surface.card`, `surface.cardBorder`, `radius.xl`, `surface.popoverShadow`; portal + `position: fixed` + viewport coordinates (see row menu convention) |
| Toolbar toggle | Outer tinted pill; selected item `surface.card` + `surface.cardShadow` + 600 weight; unselected `opacity: muted`, `color: inherit` (to prevent global `a` blue) |
| Summary pill / edit trigger | With value: tinted chip, no border; without value: `1px dashed surface.cardBorder`, `opacity: muted`; edit block uses `surface.column` + `surface.cardBorder` |
| Form controls | Prefer SiYuan native `b3-text-field` / `b3-select` / `b3-button`, appearance delegated to the theme; only containers/sections use this surface token set |
| Task document top bar | `surface.card` background + `surface.cardBorder`, 3px status color rail on the left; metadata uses tinted chips |
| Task list row | Measured by the list container, not the viewport: at `>= 640px` title and metadata share one line with metadata right-aligned before the trailing action; narrower lists fall back to the stacked two-line layout. Long titles truncate with a tooltip; metadata wraps inside its right-side zone. |
| Smart-list layout | Today / Tomorrow / Next 7 days / Unscheduled / All / Completed share one centered `880px` content column (`SMART_LIST_MAX_WIDTH`) across the Tab header, quick-add bar and task rows; Board, Calendar, Matrix and Stats stay full width. |
| Optimistic feedback | View writes (editor saves, row menu actions, document-side menus/doc bar) apply immediately and roll back on failure; view switches never show the previous view's rows. Calendar keeps its in-session view/prefs, previews drag/resize, and renames lists atomically; converting a document updates open views optimistically. |
| Motion | Overlays, dialogs and toasts enter with a short 120–160ms fade/translate animation (`quipulo-pop-in`, `quipulo-dialog-backdrop`, `quipulo-toast-in`); row backgrounds transition 120ms; all disabled under `prefers-reduced-motion`. |
| Calendar | Grid lines use `surface.cardBorder`; task chips use tinted backgrounds by priority/overdue; external calendar events keep their own colors |
| Stats | Each chart area is a `surface.card` card; axis grid lines use `surface.cardBorder`; progress track uses `surface.chipNeutralBg` |

**Don'ts**:

- Don't hard-code an off-white background or fixed light gray — that bypasses the theme; all colors must derive from theme variables/`--quipulo-*`.
- Don't stack heavy border + heavy shadow on cards/columns; flat surface hierarchy comes from whitespace, light tints, thin borders and very light shadows.
- Don't change interaction semantics for styling: `data-quipulo-*` hooks, drag, checking, keyboard paths and host call contracts stay unchanged.
- Don't extract component styles into global CSS classes; all styles in this repo use inline styles with tokens (the only exceptions are the variable table injected by `themeCss.ts` and native SiYuan classes).

---

## 4 · Internationalization and copy

- Follow SiYuan's current language; there is no separate plugin language setting. Simplified Chinese maps to `zh_CN`, and unsupported languages fall back to `en_US`.
- `packages/i18n/src/locales/{zh_CN,en_US}.json` is the single message source; sync plugin copies with `node scripts/sync-i18n.mjs` and keep both catalogs in parity.
- Never translate user data (titles, lists, tags, external event names). Quick-add supports both English and Simplified Chinese tokens.

## 5 · Task ownership (notebook)

- **Task = document:** every task belongs to a SiYuan notebook; `custom-quipulo-list` is an independent list attribute and never derives from the notebook name.
- **Default location:** settings store a default notebook id and optional parent document; invalid, closed, or missing targets produce explicit errors instead of silent fallback, and switching the default notebook clears the saved parent.
- **Overrides and movement:** the unified creation dialog and task editor share the location picker for per-task overrides and moving top-level tasks. Subtasks are child documents and cannot be moved individually.
- **Conversion and editing:** the title icon menu toggles a document's task status in place; the block menu promotes a block into a task document. All entry points reuse the unified task editor and form controls; deletes use the in-product undo/confirm flow instead of native dialogs.
