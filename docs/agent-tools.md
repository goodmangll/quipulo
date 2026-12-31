# Agent / MCP Tools

Quipulo registers its task capabilities with SiYuan's kernel Agent capability API
(`siyuan.agent.registerCapability`). The same capabilities are available to SiYuan's built-in
Agent and are projected by SiYuan's official `/mcp` server to external MCP clients. Quipulo does
not run a separate MCP server.

Verified against SiYuan 3.9.1. Older versions without the kernel Agent capability API keep the
rest of the plugin working but do not expose these tools.

## Safety model

- **Read-only by default.** `tasks_read` is registered by default whenever SiYuan exposes the
  kernel Agent capability API (SiYuan's own exposure policy can still disable it). `tasks_write` is registered only
  when **Allow agents to modify tasks** is enabled in Quipulo plugin settings (default off).
  Every write call also re-reads the setting before executing, so a stale watcher event cannot
  leave writes callable.
- **Two capabilities, two permission boundaries.** SiYuan's Agent and MCP capability policies
  allow/deny whole capabilities. Read and write are split so the read capability can stay
  exposed while the write capability is disabled in Quipulo settings, SiYuan's settings, or
  both.
- **Per-action effects.** Read actions declare `localRead`; write actions declare `localWrite`
  via `actionEffects`, allowing SiYuan's built-in Agent to apply per-action approvals.
  `readOnlyHint` is not currently set by SiYuan's plugin registration path, so external MCP
  clients that rely on that hint may treat read tools as requiring confirmation.
- **No delete.** There is no delete action. `complete` and `reopen` are idempotent.
- **Shared semantics.** Writes reuse `@quipulo/siyuan-client/taskOps` and `@quipulo/core`:
  creation uses the configured default task location; completion writes the done timestamp and
  generates the next recurring instance; no UI-only rule is duplicated in the kernel.

## Configuring exposure

1. Open **Quipulo settings** and turn on **Allow agents to modify tasks** only if the Agent
   should be allowed to create or change tasks.
2. In SiYuan's capability settings, use the **Agent** and **MCP** scopes to allow or disable
   `Quipulo tasks (read)` / `Quipulo tasks (write)` individually. Settings changes are applied
   to `/mcp` without restarting SiYuan.
3. Connect an external MCP client to SiYuan's built-in server, for example
   `http://127.0.0.1:6806/mcp` with an administrator API token (or OAuth 2.1 when configured).
   Tool names follow SiYuan's namespaced pattern:
   `plugin__siyuan_plugin_quipulo__tasks_read__<hash>` and
   `plugin__siyuan_plugin_quipulo__tasks_write__<hash>`.

## `tasks_read`

Actions: `list`, `get`, `list_lists`.

- **`list`** filters: `status` = `open` (default) / `done` / `abandoned` / `all`; `listName`
  (exact list name; `""` selects Inbox, omit to skip filtering); `priority` = `high` / `medium` /
  `low` / `none`; `dueFrom` / `dueTo` (`YYYY-MM-DD`, inclusive, compares the due date only);
  `unscheduled: true` (only tasks with no due date); `limit` 1–100 (default 20); `offset`.
  Returns `{ action, tasks, hasMore, nextOffset }`, ordered by due date with undated tasks last.
  Each task has `id`, `title`, `status`, `due`, `start`, `priority`, `listName`, `repeat`, `tags`.
- **`get`** requires `id`; `includeBody: true` adds the Markdown body (SiYuan's export
  frontmatter and duplicate title heading are removed). Returns
  `{ action, task }` including `doneAt`, `reminders`, `pinned`, and `subtaskProgress`.
- **`list_lists`** returns `{ action, lists: [{ name, openTasks }], inboxOpenTasks }`.

Dates are workspace-local ISO-shaped strings: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` (no timezone
suffix). `listName` is a task label, not a notebook. `repeat` is a product preset id or
`"custom"` for rules outside the presets, or `null` when the task does not repeat.

## `tasks_write`

Actions: `create`, `update`, `complete`, `reopen`.

- **`create`**: requires `title`; optional `due`, `start`, `priority`, `listName`, `tags`
  (without `#`), and `repeat` (`daily`, `weekly`, `monthly`, `yearly`, `workday`, `weekend`,
  `biweekly`, `monthEnd`). Uses the default task notebook/parent document from Quipulo settings;
  fails with an actionable error when no default location is available. If no default notebook is
  saved but a notebook with the default task-notebook name exists, Quipulo binds and persists that
  notebook id (re-reading live settings first so concurrent changes are not overwritten).
- **`update`**: requires `id` and at least one of `title`, `due`, `start`, `priority`,
  `listName`, `tags`, `repeat`. Patch semantics: `due: null` / `start: null` clear,
  `priority: "none"` clears, `listName: null` or `""` moves to Inbox, `tags: []` clears,
  `repeat: null` clears. Changing due shifts stored reminders by the same date delta; clearing
  due clears reminders (same rule as the task editor). If a title rename fails after attribute
  writes, the changed attributes are rolled back before reporting the error.
- **`complete`**: idempotent; marks the task done and returns `nextTaskId` when a recurring task
  generated its next instance. If completion succeeds but the next instance cannot be generated,
  `nextTaskId` is null and `warning` reports that generation failed. Already-done tasks return `changed: false`.
- **`reopen`**: idempotent; clears completion and returns `changed`. Concurrent mutations for the
  same task id are serialized so a retried `complete` cannot create duplicate next instances.

Repeat presets are converted to the stored RRULE through the same core functions as the task
editor, anchored to the due date when present (otherwise the current date). Task body editing is
left to SiYuan's native document tools; `tasks_read get` can read the body.

## Errors

Handlers throw errors that SiYuan returns as MCP `isError` results. Stable error codes:
`invalid_input`, `task_not_found`, `not_a_task`, `write_disabled`,
`task_notebook_unavailable`, `default_location_unavailable`, `task_update_failed`,
`task_create_failed`, `task_write_failed`, `kernel_read_failed`, `settings_read_failed`.
Raw kernel error details are written to the plugin log, not returned to the MCP client. The
`complete` response may include a `warning` string when recurrence generation fails.

## Scope not included in this version

Deleting tasks, creating subtasks through Agent tools, moving a task to another notebook or
parent document, renaming a list, and editing bodies. These stay in the native UI or native
SiYuan document tools.
