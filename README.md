<h1 align="center"><img src="docs/assets/brand/quipulo-mark-color.svg" alt="Quipulo logo" width="44" height="44" align="absmiddle">&nbsp;Quipulo</h1>

<p align="center"><strong>Turn SiYuan documents into tasks — dates, priorities, reminders, repeats, and built-in views.</strong></p>

<p align="center">
  <a href="LICENSE"><img src="docs/assets/badges/license.svg" alt="License: MIT"></a>
  <a href="#requirements"><img src="docs/assets/badges/siyuan.svg" alt="SiYuan >= 3.7.0"></a>
  <a href="#status"><img src="docs/assets/badges/status.svg" alt="Status: alpha"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#usage">Usage</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="apps/plugin/README.zh_CN.md">中文说明</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center"><img src="docs/assets/screenshots/calendar.png" alt="Quipulo calendar view in SiYuan"></p>

## Why Quipulo

- **Tasks are SiYuan documents.** Convert any document in place from its title icon menu; content, tags, and existing attributes stay intact.
- **One task editor everywhere.** The list, calendar, and document task bar open the same dialog for start/end times, all-day tasks, repeats, priority, list, reminders, tags, notebook, and subtasks.
- **Fast capture.** Use task menus for dates/priorities, the task editor for the full field set, or type `*date !priority ~list ^repeat #tag` in the quick-add input.
- **Built-in views.** Smart lists (Today, Tomorrow, Next 7 days, Unscheduled, All, Completed), plus Board, Calendar (month/week/day), Matrix, and Stats; **Inbox** is the built-in list for tasks without a list.
- **Reminders.** In-app toasts, desktop notifications, and a kernel-side webhook daemon that keeps working when the UI is closed.
- **Agent / MCP tools.** Read tools are registered by default for SiYuan's built-in Agent and the official `/mcp` server (subject to SiYuan's exposure settings); writes are opt-in in plugin settings. Verified on SiYuan 3.9.1.
- **English and Simplified Chinese UI.** The plugin follows SiYuan's current language.
- **Android companion app (in development).** An early Expo / React Native app that reads and writes the same SiYuan data; not yet ready for daily use.

## Screenshots

| Task list | Unified task editor |
| --- | --- |
| ![Quipulo task list](docs/assets/screenshots/list.png) | ![Quipulo task editor](docs/assets/screenshots/task-editor.png) |

## Quick Start

**0.1.0** is the first public release. Install `package.zip` from the [latest GitHub Release](https://github.com/goodmangll/quipulo/releases/latest) through SiYuan's **Settings → Marketplace → Downloaded → Install local package**, enable Quipulo, and restart SiYuan. The SiYuan marketplace listing is pending review; to build from source instead:

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Point the checkout at your SiYuan workspace as described in [Local testing](docs/local-testing.md#siyuan-target). In a linked feature worktree, `pnpm sandbox create` provides an isolated SiYuan kernel automatically.

3. Build and copy the plugin into SiYuan:

   ```bash
   pnpm build
   ```

   `scripts/link.mjs` copies the plugin into `<workspace>/data/plugins/siyuan-plugin-quipulo` and best-effort enables it when the kernel API is reachable.

4. Restart or refresh SiYuan, open **Quipulo** from the left dock, and pick a view to open the task views tab.

## Usage

- **Convert a document:** open the document title icon menu and choose **Convert to task**. Choose **Remove task status** to turn it back into a normal document without deleting its content.
- **Quick add:** enter a title with inline tokens, for example `Write report *tomorrow9:00 !high ~work ^weekly #report`.
- **Edit a task:** click a task row, click a calendar task peek's Edit action, or click a field in the document task bar to open the unified task editor.
- **Rename a list:** in the Calendar sidebar's **My lists**, click `⋯` or right-click a list to rename it across every task; a same-name target merges the lists.
- **Agent access:** connect an MCP client to SiYuan's `/mcp` endpoint for read-only access, then enable **Allow agents to modify tasks** in Quipulo settings only if writes are needed. See [Agent / MCP tools](docs/agent-tools.md).

## Mobile App (in development)

> **Work in progress:** the Android app is under active development and is not yet feature-complete or recommended for daily use.

The Android app lives in [`apps/app`](apps/app). Build and test commands are listed in [CONTRIBUTING.md](CONTRIBUTING.md#tests-and-checks); prerequisites are listed under [Requirements](#requirements).

## Requirements

- **Plugin:** SiYuan `3.7.0` or newer (desktop: Windows, macOS, Linux, or Docker web UI); Agent / MCP tools are verified on SiYuan `3.9.1`
- **Source build:** Node.js 22+ and pnpm 10+ (versions pinned in CI)
- **Android app (in development):** npm, Android SDK, JDK 17, and Gradle

## Development

Quipulo is a pnpm monorepo; `packages/*` are consumed directly through path aliases and are not published to npm. See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, architecture rules, test commands, and CI setup.

## Documentation

- [Brand guidelines](docs/brand-guidelines.md): logo files, clear space, colours, and usage
- [Attribute schema](docs/attribute-schema.md): persisted task attributes and their current contract
- [Agent / MCP tools](docs/agent-tools.md): capability split, exposure settings, and tool reference
- [UI/UX guidelines](docs/ui-ux-guidelines.md): desktop theme, layout, tokens, and interaction conventions
- [Local testing](docs/local-testing.md): SiYuan target resolution, worktree sandboxes, integration tests, and Android/Maestro conventions
- [Release SOP](docs/release-sop.md): versioning, release gates, packaging, and SiYuan bazaar listing
- [Contributing guide](CONTRIBUTING.md): setup, tests, and submission workflow
- [Plugin user guide](apps/plugin/README.md) · [Chinese plugin guide](apps/plugin/README.zh_CN.md)
- [Agent instructions](AGENTS.md): topic-to-document reference map

## Status

Quipulo 0.1.0 is the first public release. The desktop plugin is available from the GitHub Release and from the SiYuan marketplace once the listing is approved. Pre-1.0 releases may change the UI, stored attributes, and plugin behavior without backward-compatibility guarantees; see the [attribute schema](docs/attribute-schema.md) for the current contract. The Android app is still under active development and is not ready for general use.

## Support

- Open an issue in this repository for bugs and feature requests.
- Include your SiYuan version, plugin version, operating system, and reproduction steps.
- For security issues, avoid posting sensitive workspace data or tokens publicly.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR and follow the [Code of Conduct](CODE_OF_CONDUCT.md). Keep changes focused and tested.

## License

MIT. See [LICENSE](LICENSE).
