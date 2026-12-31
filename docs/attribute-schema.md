# Attribute Contract (Attribute Schema)

> How task data is stored in SiYuan. Quipulo has not been released, so there is no backward-compatibility guarantee: change `ATTR`, the matching tests, and this document together.

## 1 · Model

- **Task = SiYuan document** (`type='d'`), and only counts if it has `custom-quipulo-task="1"`.
- **Subtask = child document**; the parent-child relationship is expressed by file-tree position (not an attribute).
- **List = `custom-quipulo-list`**, independent of the notebook; absent = **Inbox** (not assigned to a list).
- All other semantics live on **block attributes** (12 total, see §3).

Tasks must be explicitly marked so a note library's documents are not all treated as tasks.

## 2 · Attribute name rules

| # | Rule | Consequence of violation |
|---|---|---|
| **N1** | Attribute names are lowercase (SiYuan silently lowercases names) | Uppercase characters are stored lowercased, so reads using the original casing fail |
| **N2** | Only `[a-z0-9-]`; first character and the character after `custom-` must be a letter | The kernel rejects the whole operation |
| **N3** | Always keep the `custom-` prefix | Manual edits in SiYuan's attribute panel add it automatically, which would create two names for one field |

Attribute names always come from the `ATTR` constants in `packages/core/src/model/attrs.ts`; unit tests assert every value matches `^custom-quipulo-[a-z][a-z0-9-]*$`, and SQL builders must use `ATTR` instead of hardcoded strings.

## 3 · Attribute table

All attributes live on the **document block** (`type='d'`).

| Attribute | Value format | Semantics | Absent / deleted |
|---|---|---|---|
| **`custom-quipulo-task`** | `1` | Task predicate: only blocks with it count as tasks | Deleted = no longer a task (content kept) |
| `custom-quipulo-pin` | `1` | Pinned | Absent = not pinned |
| `custom-quipulo-due` | `yyyyMMdd` (all-day) or `yyyyMMddHHmm` | Due | Absent = no due date |
| `custom-quipulo-start` | Same as above | Start | Absent = none |
| `custom-quipulo-pri` | `1` high / `2` medium / `3` low | Priority | Absent = none (invalid values such as `0` parse as none) |
| `custom-quipulo-remind` | Space-separated absolute timestamps `yyyyMMddHHmm` | Reminders | Absent = no reminders |
| `custom-quipulo-repeat` | RRULE substring (`FREQ`/`INTERVAL`/`COUNT`/`UNTIL`/`BYDAY`/`BYMONTHDAY`/`EXDATE`) | Recurrence rule | Absent = no repeat |
| `custom-quipulo-repeat-from` | `due` / `done` | Recurrence base | Absent = `due` |
| `custom-quipulo-list` | Text | List name | Absent or empty = **Inbox** |
| `custom-quipulo-done` | `yyyyMMddHHmm` | Completion time | Non-empty = completed |
| `custom-quipulo-abandoned` | `1` | Abandoned (independent of deletion) | Absent = not abandoned |
| `custom-quipulo-spent` | Integer (pomodoro count) | Pomodoros spent | Absent = 0 |

**List is independent of the notebook.** Never use the notebook name as a list fallback, and keep notebook identity out of list view models; a notebook is a storage location, not a list.

**Built-in SiYuan attributes used** (not `custom-`, not owned by this plugin):

| Attribute | How it is used |
|---|---|
| `tags` | Task tags use SiYuan's built-in `tags`; do not create `custom-quipulo-tags` |
| `title` / `name` / `memo` / `bookmark` / `created` / `updated` | SiYuan's own semantics, read-only |

### 3.1 Value format conventions

SiYuan validates attribute names but not values, so value-format handling is enforced by plugin code:

| Rule | Content | Why |
|---|---|---|
| **V1 Invalid value = treat the attribute as absent, never throw** | e.g. `custom-quipulo-due="2026-10-04"` (hyphens) → no due date | Invalid input must never crash views or writes |
| **V2 Dates have only two valid lengths** | 8 digits = all-day; 12 digits = with time; other lengths are invalid | String comparison equals time comparison |
| **V3 Empty string = delete the attribute** | SiYuan treats an empty `setBlockAttrs` value as attribute deletion | Do not use `""` as an "empty value" |
| **V4 Multiple reminders separated by a single space, ascending** | No JSON, no commas | Human-readable and SQL-friendly |
| **V5 Recurrence end conditions folded into one RRULE string in `custom-quipulo-repeat`** | Not split into `-until` / `-count` / `-exdate` attributes | One flexible recurrence field |

## 4 · Pre-release evolution

Quipulo has never been released. There is no backward-compatibility, migration, or dual-write guarantee: stored data may change between development builds. When changing an attribute name, format, or semantics, update `ATTR`, all read/write/SQL sites, tests, and this document in the same change.

On reading an invalid or unknown `custom-quipulo-*` attribute, ignore it defensively: do not error, clear, or rewrite it. `custom-quipulo-task` remains the task predicate; if task semantics expand, add another attribute rather than reusing this marker for a different meaning.
