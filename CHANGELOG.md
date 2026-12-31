# Changelog

All notable changes to Quipulo are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Quipulo was not publicly released before 0.1.0.

## [Unreleased]

## [0.1.0] - 2027-01-01

> Compatibility: SiYuan >= 3.7.0. No upgrade action required.

### Added
- Turn SiYuan documents into tasks in place from the document title icon menu; task content, tags, and sub-documents stay in SiYuan, and tasks can be converted back to normal documents without losing content.
- Unified task editor from the list, calendar, and document task bar for start/end dates, all-day tasks, priorities, lists, repeats, reminders, tags, notebook/location overrides, and subtasks.
- Built-in views: Today, Tomorrow, Next 7 days, Unscheduled, All, and Completed smart lists, plus Board, Calendar (month/week/day), Matrix, and Stats. Rename a list across every task from the Calendar sidebar.
- Quick add with inline tokens such as `*tomorrow9:00 !high ~work ^weekly #report`, and quick creation from the list and calendar.
- Repeating tasks that create the next occurrence when completed; reminders with in-SiYuan toasts, desktop notifications, and an optional kernel-side webhook that keeps working while the UI is closed.
- Default task notebook/location with an optional default parent document, per-task location overrides, and automatic binding when a notebook named `任务` exists.
- Agent / MCP capabilities for SiYuan's built-in Agent and official `/mcp`: `tasks_read` (list/get/list_lists) is registered by default (subject to SiYuan's capability exposure policy); `tasks_write` (create/update/complete/reopen) is opt-in via the **Allow agents to modify tasks** plugin setting, defaults off, and is re-checked at execution time.
- English and Simplified Chinese UI following SiYuan's current language; light/dark theme-following surfaces, responsive task rows, keyboard-accessible location picker, and a marketplace-ready plugin page with preview image and packaged screenshots.

[Unreleased]: https://github.com/goodmangll/quipulo/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/goodmangll/quipulo/releases/tag/v0.1.0
