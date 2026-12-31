# Local Development and Testing

## Agent contract

- Do not hand-write or hand-edit `.local/siyuan.json`; use `pnpm sandbox target set --workspace PATH` (optional `--api` / `--token`), inspect with `pnpm sandbox target show [--json]`, remove with `pnpm sandbox target clear`.
- Isolated targets come only from `pnpm sandbox create` in a linked worktree; it allocates a free port, token, and workspace automatically. Never hand-edit ports or attach a sandbox to the primary worktree.
- Never run `pnpm test:int` or device flows against the daily production workspace from a linked worktree. If `target show` reports no target or `missing`, stop and create/configure one.
- Check `pnpm sandbox doctor` before/after; clean up with `pnpm sandbox destroy NAME`. Leave automatic idle hibernation/GC enabled unless a sandbox is intentionally pinned.
- If Docker, the target, or an approval is unavailable, stop and report instead of weakening checks or touching another worktree's sandbox.

## SiYuan target

Every worktree resolves one SiYuan target. Build, integration, and device scripts all use the same resolver; there is no per-script configuration format.

**Precedence (per field):**

1. Environment variables: `SIYUAN_WORKSPACE`, `SIYUAN_API_URL`, `SIYUAN_API_TOKEN` (`SIYUAN_URL` / `SIYUAN_TOKEN` are accepted as legacy aliases for the endpoint/token).
2. The current worktree's **sandbox binding** — derived from the primary worktree's `.local/sandbox/sandboxes/<name>/.sandbox.json`; no pointer file is written into the worktree.
3. The optional tool-managed target file `.local/siyuan.json` in the current worktree.
4. Defaults (`http://127.0.0.1:6807`, `~/.config/siyuan/api-token`, common workspace paths) — **allowed only in the primary worktree or when an explicit target above is present**. A linked worktree with no binding, manual file, or env target resolves to no target and tests skip with a diagnostic instead of touching the daily workspace.

**External/daily target: manage it with the CLI, not by hand:**

```bash
pnpm sandbox target set --workspace /path/to/SiYuan
# optional external endpoint/credentials:
pnpm sandbox target set --api http://127.0.0.1:6807 --token <token>

pnpm sandbox target show           # effective values + sources; token value is never printed
pnpm sandbox target show --json
pnpm sandbox target clear          # remove the manual target file
```

`target set` validates the workspace directory and API URL, merges with existing file fields, writes `.local/siyuan.json` atomically, and enforces mode `0600`. For reference, the file shape is:

```json
{
  "siyuanWorkspace": "/path/to/SiYuan",
  "siyuanApi": "http://127.0.0.1:6807",
  "siyuanToken": "your-siyuan-api-token"
}
```

The primary worktree normally only needs `siyuanWorkspace` (API defaults to 6807 and the token defaults to the token file). `siyuanApi` / `siyuanToken` are for a non-default endpoint or explicit credentials. Linked worktrees do not need this file: `pnpm sandbox create` establishes their binding. Custom external ports are validated for format/reachability only; isolated local kernels must use `pnpm sandbox create` so the port pool is managed for you.

The shared resolver is `scripts/sandbox/lib/target.mjs`; it feeds `scripts/link.mjs`, `pnpm test:int`, `seed-device-fixture.mjs`, `app-secret-check.mjs`, `app-selftest.mjs`, and the sandbox CLI.

## Worktree sandboxes (`pnpm sandbox`)

Every SiYuan workspace allows one kernel at a time (`.lock` in the workspace root). Sharing one kernel, workspace, and plugin directory across worktrees makes the last `build` win and mixes test data. The project tool keeps the invariant **1 worktree : 1 sandbox = (container, workspace, port, token)**.

```bash
pnpm sandbox create                  # In a linked worktree: create/ensure its sandbox and binding
pnpm sandbox list                    # All sandboxes: state, idle age, TTL, port, branch, worktree
pnpm sandbox status NAME             # Port, URL, access code, idle evidence, TTL
pnpm sandbox link NAME               # Run scripts/link.mjs in that sandbox and enable the plugin
pnpm sandbox test NAME               # Run pnpm test:int against that sandbox
pnpm sandbox env NAME                # Print exportable SIYUAN_* variables
pnpm sandbox start NAME / stop NAME  # Wake (seconds) / hibernate (workspace kept)
pnpm sandbox pin NAME / unpin NAME   # Pin against idle GC
pnpm sandbox destroy NAME            # Remove container, workspace, and binding
pnpm sandbox gc [--dry-run]          # Idle hibernation, max-TTL cleanup, orphan reconciliation
pnpm sandbox doctor                  # Docker/disk/ports/image/plugins/isolation/timer checks
pnpm sandbox auto install|status     # Optional systemd user timer for idle GC (Linux)
```

How it is wired:

- **Runtime state** lives in the primary worktree under `.local/sandbox/` (`config.json`, `sandboxes/`, `trash/`, `audit.log`). It is discovered from `git worktree list`, never from the shell's script path. Runtime data is gitignored.
- **Binding**: sandbox metadata records its `worktree`; the shared resolver finds the matching sandbox for the current worktree. `create`/`destroy` never rewrite a worktree config file and there is no backup file. `destroy` removes the binding by removing the sandbox metadata.
- **Port pool**: the saved host port is allocated from `portRange` (default `6901–6999`), bind-tested, and persisted. Daily SiYuan port `6807` is never allocated. An image digest, container name, and worktree label are recorded in sandbox metadata (mode `0600`).
- **Primary worktree protection**: `create` refuses the primary worktree because it normally targets daily SiYuan. Use a linked feature worktree for sandboxes.
- **CI mode**: `pnpm sandbox ci up` / `ci env` / `ci down` use the same lifecycle, port pool, and plugin bootstrap as an ephemeral sandbox; there is no fixed `6808` port and no config file write. `ci env` prints export lines and appends `SIYUAN_*` to `$GITHUB_ENV` when set. CI runs this flow in [.github/workflows/device.yml](../.github/workflows/device.yml) and the `integration` job of [.github/workflows/verify.yml](../.github/workflows/verify.yml).
- **Config source** for defaults/overrides is `.local/sandbox/config.json` in the primary worktree (image, memory/CPU, idle/max TTL, port range, max running, notebook name).

## Integration tests

Integration tests skip with a diagnostic message when no target is configured or the kernel is unreachable. Never point them at a production workspace; CI sets `QUIPULO_TEST_REQUIRE_KERNEL=1` (or run `pnpm verify:int`) so missing/unreachable kernels fail instead of skipping. The Agent/MCP integration file (`tests/integration/agentMcp.test.ts`) additionally needs the built plugin copied into the target workspace (`pnpm build` / `node scripts/link.mjs`); with `QUIPULO_TEST_REQUIRE_KERNEL=1` it fails rather than skips when the plugin capabilities are not registered. In a linked feature worktree:

```bash
pnpm sandbox create            # isolated kernel + binding for this worktree
pnpm build                    # copies the plugin into that sandbox workspace
pnpm sandbox test NAME        # runs pnpm test:int against that sandbox
pnpm sandbox destroy NAME     # removes container, workspace, and binding
```

No export/eval is needed: the resolver reads the sandbox binding automatically. From the primary worktree, configure `.local/siyuan.json`; for a disposable CI-style kernel run `pnpm sandbox ci up` and `eval "$(pnpm --silent sandbox ci env)"` before tests (GitHub Actions runs `pnpm sandbox ci env` to write `$GITHUB_ENV`).

## Mobile verification (Android / Maestro)

- **Only one emulator at a time.** Emulators, Gradle, Maestro, and kernel sandboxes share workstation memory; check `uptime` and `adb devices` before starting.
- Use `adb` / `emulator` from `PATH` or your local Android SDK path, and keep `ANDROID_HOME` set for the shell.
- Don't reuse another session's emulator; if the app repeatedly backgrounds or taps are ignored while unit tests pass, suspect the environment before the code.
- Clean up after yourself: `adb emu kill`, and `cd apps/app/android && ./gradlew --stop` to stop the Gradle daemon.

## Metro owns 8081

The debug build hardcodes the dev server port to 8081, so only one Metro may run and it must belong to this worktree. `scripts/app-selftest.mjs` reuses a Metro whose `cwd` matches this worktree, takes over `(deleted)` zombies, and rejects another live directory unless `--take-over-metro` is passed. Check the owner with:

```bash
ss -ltnp 'sport = :8081'
readlink /proc/<pid>/cwd
```

## `apps/app` dependencies

`apps/app` is not in the pnpm workspace (React 19 vs React 18, see `pnpm-workspace.yaml`); it has its own `node_modules` and `package-lock.json`. Install it as described in [CONTRIBUTING Setup](../CONTRIBUTING.md#setup), and reinstall after dependencies change. Missing modules surface as Expo plugin resolution errors or failed type-aware lint.

## Maestro `inputText` limit

Maestro types text character by character; long input hits the device server's 120-second timeout and reports as a missing element. **Each `inputText` must stay within 9 characters**; split longer strings into chunks. `subflows/connect-fill.yaml` uses fixed 9-character chunks, `flows/02-create.yaml` splits its title and date token, and `subflows/create-one.yaml` keeps its 8-character title in one segment. Only length matters.

## Asserting after `inputText`

After typing, the IME stays open and Maestro only sees the topmost window, so tapping app buttons or asserting the main screen fails. Use keyboard actions instead:

```text
inputText → pressKey: ENTER → pressKey: BACK → stopApp / launchApp → assert
```

`ENTER` submits through `onSubmitEditing`; `BACK` closes the modal sheet while dismissing the keyboard; restarting the app clears IME/modal interference and proves the data was persisted to SiYuan rather than only shown optimistically. `subflows/create-one.yaml`, `flows/02-create.yaml`, and `flows/08-calendar-add.yaml` follow this pattern.

## Device self-test failures

Separate environment failures from code failures: check Metro ownership and Android ANR/system dialogs first. `scripts/app-secret-check.mjs` exits with code 2 when the environment is not ready, never as a pass.
