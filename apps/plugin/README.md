# Quipulo

**Turn SiYuan documents into tasks — due dates, priorities, reminders, repeats, and built-in views — without moving your notes out of SiYuan.**

![Quipulo task list with quick add, priorities, due dates, and lists](screenshots/list.png)

Quipulo treats every task as a SiYuan document, so task content, tags, and sub-documents stay in your workspace. Schedule work in the unified task editor, plan in the built-in views, and get reminders even when the SiYuan window is closed.

## Highlights

- **Tasks are SiYuan documents.** Convert a note in place from its title icon menu; content, tags, and existing attributes stay intact. Subtasks are sub-documents.
- **One task editor everywhere.** The list, calendar, and document task bar open the same editor for dates, all-day tasks, priorities, lists, repeats, reminders, tags, location, and subtasks.
- **Fast capture.** Add tasks from the list or calendar, or type `*tomorrow9:00 !high ~work ^weekly #report` in quick add.
- **Built-in views.** Smart lists (Today, Tomorrow, Next 7 days, Unscheduled, All, Completed) plus Board, Calendar (month/week/day), Matrix, and Stats. Lists are task labels, independent of notebooks; an empty list is Inbox.
- **Reminders that keep working.** In-SiYuan toasts, desktop notifications, and an optional webhook sent by the kernel daemon while the UI is closed.
- **Agent / MCP access (optional).** Read tools are registered by default for SiYuan's built-in Agent and official `/mcp`; write tools are opt-in.
- **English and Simplified Chinese UI**, following SiYuan's current language.

## Quick start

1. Install and enable **Quipulo** in SiYuan.
2. Open **Quipulo settings** (the gear next to the plugin) and choose a **default task notebook** and optional **default parent document**.
3. Open **Quipulo** from the left dock. Use **+ New task** or the quick-add field to create your first task.
4. Select a task row or calendar task to open the task editor; edit the document body in SiYuan's native editor.
5. Optional: configure in-app reminders, desktop notifications, or a webhook URL in plugin settings.

## Views and reminders

Smart lists cover **Today**, **Tomorrow**, **Next 7 days**, **Unscheduled**, **All**, and **Completed**. **Board**, **Calendar** (month/week/day), **Matrix**, and **Stats** group the same open tasks in different ways. In the Calendar sidebar's **My lists**, use `⋯` or right-click a list to rename it across every task; renaming onto an existing list merges them.

The front end shows in-SiYuan toasts and desktop notifications. A kernel daemon sends webhooks with the UI closed.

![Unified task editor for dates, priority, list, repeat, reminder, tags, location, and subtasks](screenshots/task-editor.png)

## Agent / MCP (optional)

Quipulo registers a read-only capability (`tasks_read`) by default with SiYuan's kernel Agent API, so it is available to SiYuan's built-in Agent and the official `/mcp` server. The write capability (`tasks_write`: create, update, complete, reopen tasks) is registered only after **Allow agents to modify tasks** is enabled in Quipulo settings (default off).

SiYuan's capability settings decide which tools are exposed: **Settings → AI → Capabilities → Provide via MCP** for external clients, or **Agent use** for the built-in Agent. External MCP clients connect to SiYuan's `/mcp` endpoint with an API token (or OAuth). See [Agent / MCP tools](https://github.com/goodmangll/quipulo/blob/main/docs/agent-tools.md) for the tool reference and safety model.

## Settings and permissions

- **Default task location:** choose the default notebook and optional parent document in plugin settings; without a saved notebook, Quipulo uses an existing notebook named `任务` when present, otherwise ask you to choose one.
- **Reminders:** configure in-app toasts, desktop notifications, and the optional webhook URL in plugin settings.
- **Privacy:** task data is stored as attributes on documents in your own SiYuan workspace. Quipulo has no server and collects no telemetry. Network requests only happen when you configure a webhook or connect an Agent/MCP client to SiYuan.
- **Compatibility:** desktop plugin for Windows, macOS, Linux, and the Docker web UI; requires SiYuan 3.7.0 or newer. Agent/MCP tools are verified on SiYuan 3.9.1. Not available for mobile frontends.
- **Bodies stay native:** task text lives in SiYuan's native editor; Quipulo manages task fields and views.

## Support and license

Report bugs and feature requests at [github.com/goodmangll/quipulo/issues](https://github.com/goodmangll/quipulo/issues). Include your SiYuan version, operating system, plugin version, and steps to reproduce. For security issues, avoid posting workspace data or API tokens.

Development, architecture, and tests: [CONTRIBUTING.md](https://github.com/goodmangll/quipulo/blob/main/CONTRIBUTING.md) and [attribute schema](https://github.com/goodmangll/quipulo/blob/main/docs/attribute-schema.md).

MIT
