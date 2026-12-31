# @quipulo/siyuan-client

SiYuan **kernel HTTP client**: attribute read/write, SQL queries, document-tree operations, notebook/task location, and bounded waits.

## Design: injected transport

This package never imports `siyuan`; requests go through an injected transport:

```ts
setTransport(async (url, data) => { /* the host decides how to send */ });
```

The same code therefore runs in three modes:

| Context | Transport |
| --- | --- |
| Plugin | SiYuan's `fetchSyncPost` |
| Unit tests | Fake transport asserting endpoints and payloads |
| Integration tests | Real HTTP transport against a SiYuan kernel |

> Pitfall: when injecting SiYuan's `fetchPost`, use `fetchSyncPost` instead. `fetchPost` without a callback resolves to `undefined` and fails silently.

## Layout

| Path | Contents |
| --- | --- |
| `api/blocks.ts` | Kernel API wrappers and the transport injection point |
| `api/views.ts` | View queries, task creation/location, notebook operations (I/O only) |
| `taskOps.ts` | Task create/done/repeat operations shared by hosts |
| `util/waitFor.ts` | Bounded polling until a write becomes visible in the kernel index |

`waitFor` lives here rather than in `@quipulo/core` because it exists for a SiYuan-specific reason: SQL index visibility lags after `setBlockAttrs`, so callers poll until the value appears.

## Dependencies

Only [`@quipulo/core`](../core/README.md) (plus `@quipulo/i18n`). It must not import React (no view dependencies) or `siyuan` (transport is injected). Enforced by `pnpm check:deps`; test commands are in [CONTRIBUTING.md](../../CONTRIBUTING.md#tests-and-checks).
