/**
 * Connection session storage: **token must never live in plaintext storage**.
 *
 * ## Why this file exists
 *
 * Connection info (SiYuan URL + API token) used to be stored as one JSON string in `AsyncStorage`
 * (RN) / `localStorage` (WebView), while the token can read/write the **entire SiYuan workspace**.
 * Now the token goes through required "sensitive storage" (on RN, Android Keystore-backed
 * `expo-secure-store`), leaving only `baseUrl` in plaintext.
 *
 * This file pins three things:
 *   1. **No token byte may appear in plaintext** — plaintext holds only `baseUrl`, secret storage holds the token;
 *   2. `loadConn` requires both halves and never accepts a plaintext token;
 *   3. `clearConn` clears both places so no orphaned token remains.
 */

import type { KeyValueStore } from "@quipulo/ui/app/session";
import { clearConn, CONN_KEY, loadConn, saveConn, TOKEN_KEY } from "@quipulo/ui/app/session";
import { describe, expect, it, vi } from "vitest";

/** In-memory storage plus a peek at raw contents to assert what is in plaintext */
interface MemStore extends KeyValueStore {
    data: Map<string, string>;
    raw: () => string;
}

function memStore(init?: Record<string, string>): MemStore {
    const data = new Map<string, string>(Object.entries(init ?? {}));
    return {
        data,
        raw: () => [...data.values()].join("\n"),
        async read(key) {
            return data.get(key) ?? null;
        },
        async write(key, value) {
            data.set(key, value);
        },
        async remove(key) {
            data.delete(key);
        },
    };
}

const TOKEN = "tok-2f9c1b7a4e";
const BASE = "http://192.168.5.5:6807";

describe("S-N3 with sensitive storage: token goes only into sensitive storage", () => {
    it("after save, token is absent from plaintext (only baseUrl remains)", async () => {
        const plain = memStore();
        const secret = memStore();
        await saveConn(plain, { baseUrl: BASE, token: TOKEN }, secret);

        expect(secret.data.get(TOKEN_KEY)).toBe(TOKEN);
        expect(plain.raw()).not.toContain(TOKEN);
        expect(JSON.parse(plain.data.get(CONN_KEY)!)).toEqual({ baseUrl: BASE });
    });

    it("round trip: loadConn restores full connection", async () => {
        const plain = memStore();
        const secret = memStore();
        await saveConn(plain, { baseUrl: BASE, token: TOKEN }, secret);
        expect(await loadConn(plain, secret)).toEqual({ baseUrl: BASE, token: TOKEN });
    });

    it("clearConn clears both places (no half-cleared state)", async () => {
        const plain = memStore();
        const secret = memStore();
        await saveConn(plain, { baseUrl: BASE, token: TOKEN }, secret);
        await clearConn(plain, secret);
        expect(plain.data.size).toBe(0);
        expect(secret.data.size).toBe(0);
        expect(await loadConn(plain, secret)).toBeNull();
    });

    it("only baseUrl (token never written) is treated as invalid connection", async () => {
        const plain = memStore({ [CONN_KEY]: JSON.stringify({ baseUrl: BASE }) });
        expect(await loadConn(plain, memStore())).toBeNull();
    });

    it("plaintext token is ignored", async () => {
        const plain = memStore({ [CONN_KEY]: JSON.stringify({ baseUrl: BASE, token: TOKEN }) });
        expect(await loadConn(plain, memStore())).toBeNull();
    });

    it("secret storage read failure → treated as disconnected (no plaintext fallback)", async () => {
        const plain = memStore({ [CONN_KEY]: JSON.stringify({ baseUrl: BASE }) });
        const secret = memStore();
        secret.read = vi.fn(async () => {
            throw new Error("Keystore read failed");
        });
        expect(await loadConn(plain, secret)).toBeNull();
    });
});
