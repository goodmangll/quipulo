# Changelog

All notable changes to Quipulo are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Quipulo was not publicly released before 0.1.0.

## [Unreleased]

### Added
- Manage subtasks from the document task bar's task editor, matching the list and calendar editors.
- Marketplace-ready plugin detail page: rewritten English and Simplified Chinese READMEs, a 1024×768 plugin preview image, packaged screenshots, and explicit `icon` / `preview` / search keywords in `plugin.json`.
- Agent / MCP task capabilities for SiYuan's built-in Agent and official `/mcp`: `tasks_read` (list/get/list_lists) is registered by default (subject to SiYuan's capability exposure policy); `tasks_write` (create/update/complete/reopen) is opt-in via the new **Allow agents to modify tasks** setting, defaults off, and is re-checked at execution time.
- New plugin setting **Allow agents to modify tasks** (default off), with live capability registration/unregistration when toggled.
- Real-kernel MCP integration test covering default read-only exposure, settings-driven write registration, task create/list/update/complete/reopen, recurring completion, idempotency, and MCP exposure-policy enforcement; unit tests cover rollback, reminder shifting, concurrency, and recurrence-failure warnings.
