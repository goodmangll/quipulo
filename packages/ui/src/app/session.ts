/**
 * Connection session: SiYuan address + token → a `siyuan-client` transport.
 *
 * ★ This is the entire cost of "reusing the 682-line API layer" — `packages/siyuan-client` was designed with request sending
 *   as an injection point, so switching hosts only replaces this one function; not a character of the API layer changes.
 *
 * ★ Why it moved from the host layer to the shared layer: except for the **4 lines storing the token**,
 *   it has no host dependencies. React Native has no `localStorage`, but "something that can read/write strings"
 *   is enough — so storage is an injection point (`KeyValueStore`), instead of every shell copying its own.
 *
 * ⚠️ The token is never stored in plaintext on disk. Secret storage is required
 *    (on RN, Android Keystore-backed `expo-secure-store`): the token goes only there and
 *    plaintext keeps only `baseUrl`.
 */

import type { KernelResponse } from "@quipulo/siyuan-client/api/blocks";
import { setTransport } from "@quipulo/siyuan-client/api/blocks";

export interface Conn {
    /** E.g. `http://192.168.5.5:6807` (no trailing slash) */
    baseUrl: string;
    token: string;
}

/**
 * Storage injection point. **Deliberately async** — Web's `localStorage` is synchronous, while React Native's
 * `AsyncStorage` is asynchronous; only an async signature can be implemented by both (sync would lock RN out).
 */
export interface KeyValueStore {
    read: (key: string) => Promise<string | null>;
    write: (key: string, value: string) => Promise<void>;
    remove: (key: string) => Promise<void>;
}

/** Plaintext storage key: only non-sensitive fields like `baseUrl` */
export const CONN_KEY = "quipulo.conn";
/** Secret storage key: holds only the token */
export const TOKEN_KEY = "quipulo.conn.token";

/**
 * Dedicated storage for the sensitive field (token).
 *
 * Same shape as `KeyValueStore` — but it **must** be encrypted (Android Keystore /
 * iOS Keychain). Required by every connection helper so the token never touches plaintext storage.
 */
export type SecretStore = KeyValueStore;

/** The connection info in plaintext (**no token**) */
interface PlainConn {
    baseUrl: string;
}

/**
 * Read connection: plaintext supplies `baseUrl`, secret storage supplies the token.
 * If either is missing (or storage cannot be read), there is no usable connection.
 */
export async function loadConn(store: KeyValueStore, secret: SecretStore): Promise<Conn | null> {
    try {
        const raw = await store.read(CONN_KEY);
        if (!raw) {
            return null;
        }
        const p = JSON.parse(raw) as Partial<PlainConn>;
        if (!p.baseUrl) {
            return null;
        }
        const token = await secret.read(TOKEN_KEY);
        return token ? { baseUrl: p.baseUrl, token } : null;
    } catch {
        return null;
    }
}

/**
 * Write connection: token goes to secret storage, plaintext keeps only `baseUrl`.
 *
 * Note the order: **write secret storage first**. Otherwise a failed secret write leaves
 * "token removed from plaintext / not in secret storage" = the user's connection silently cleared.
 */
export async function saveConn(store: KeyValueStore, c: Conn, secret: SecretStore): Promise<void> {
    await secret.write(TOKEN_KEY, c.token);
    await store.write(CONN_KEY, JSON.stringify({ baseUrl: c.baseUrl } satisfies PlainConn));
}

/** Disconnect: clear both (clearing only plaintext leaves an orphaned token) */
export async function clearConn(store: KeyValueStore, secret: SecretStore): Promise<void> {
    try {
        await store.remove(CONN_KEY);
    } catch {
        // Even if this fails, still clear secret storage
    }
    try {
        await secret.remove(TOKEN_KEY);
    } catch {
        // Same: this is disconnecting; storage errors must not block the UI
    }
}

/** Normalize user input: strip trailing slash, add protocol (users likely type only `192.168.5.5:6807`) */
export function normalizeBaseUrl(input: string): string {
    let s = (input ?? "").trim().replace(/\/+$/, "");
    if (s && !/^https?:\/\//i.test(s)) {
        s = `http://${s}`;
    }
    return s;
}

export async function call(c: Conn, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    const res = await fetch(c.baseUrl + path, {
        method: "POST",
        headers: {
            "Authorization": `Token ${c.token}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body ?? {}),
    });
    let json: unknown = null;
    try {
        json = await res.json();
    } catch {
        json = null;
    }
    return { status: res.status, json };
}

/**
 * Install the transport — after this all `siyuan-client` calls go through here.
 *
 * ⚠️ Same trap as the plugin side: SiYuan's `fetchPost` resolves to `undefined` without a callback,
 *    so here we must **await res.json() ourselves** and return the result, not rely on callbacks.
 */
export function installTransport(c: Conn): void {
    setTransport(async (url, data) => {
        const res = await fetch(c.baseUrl + url, {
            method: "POST",
            headers: {
                "Authorization": `Token ${c.token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify(data ?? {}),
        });
        const json = (await res.json()) as KernelResponse;
        // Token invalidation must be immediately visible — otherwise every later operation fails as "empty data", hard to trace
        if (res.status === 401 || (json.code === -1 && /auth|token/i.test(json.msg ?? ""))) {
            throw new Error("结绳：连接已失效（token 无效或已更换），请回设置页重填");
        }
        return json;
    });
}

export type PingResult
    = | { ok: true; version: string }
        | { ok: false; kind: "unreachable" | "token" | "version" | "notSiYuan"; message: string };

/**
 * "Test connection" — the error kinds must be **reported separately**, or users can't tell a wrong address from a wrong token.
 */
export async function ping(c: Conn): Promise<PingResult> {
    let version: string;
    try {
        const { status, json } = await call(c, "/api/system/version", {});
        if (status === 401) {
            return { ok: false, kind: "token", message: "token 无效或已更换（HTTP 401）" };
        }
        const d = json as { code?: number; msg?: string; data?: unknown };
        if (d?.code !== 0 || typeof d?.data !== "string") {
            return { ok: false, kind: "notSiYuan", message: `这个地址响应了，但不像是思源内核：${d?.msg || status}` };
        }
        version = d.data;
    } catch (e) {
        return {
            ok: false,
            kind: "unreachable",
            message: `连不上这个地址：${(e as Error)?.message ?? e}`,
        };
    }

    // ★ Must also call an **authenticated** endpoint: `/api/system/version` is public,
    //   so using it to validate the token would **report success even for a wrong token** (caught by integration test A2).
    //   Chose `/api/query/sql` because every later view uses it — only if it works is the connection truly usable.
    try {
        const { status, json } = await call(c, "/api/query/sql", { stmt: "select 1 as n" });
        const q = json as { code?: number; msg?: string };
        if (status === 401 || q?.code !== 0) {
            return {
                ok: false,
                kind: "token",
                message: `token 无效或权限不足（${status === 401 ? "HTTP 401" : q?.msg || `code ${q?.code}`}）`,
            };
        }
    } catch (e) {
        return { ok: false, kind: "token", message: `token 校验失败：${(e as Error)?.message ?? e}` };
    }

    // Too-old versions may lack attribute APIs — say so clearly instead of showing incomprehensible errors
    const [maj, min] = version.split(".").map(x => parseInt(x, 10));
    if (!(maj > 3 || (maj === 3 && min >= 7))) {
        return { ok: false, kind: "version", message: `思源版本 ${version} 过低（需要 3.7.0+）` };
    }
    return { ok: true, version };
}
