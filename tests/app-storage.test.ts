/**
 * Host-side storage wiring gate for private token storage.
 *
 * Two layers:
 *
 * 1. **Pure logic**: `makeStore` in `apps/app/src/kv.ts` — forwards calls + never throws.
 *    It runs here because that file deliberately **imports no RN modules**.
 * 2. **Wiring**: the token must go through `expo-secure-store`, never `AsyncStorage`.
 *    This **cannot run** in Node (Keystore only exists on Android), so a **source-level check**
 *    guards it: remove `secret` from a call site or wire `secret` back to AsyncStorage and this goes red.
 *    This matches existing repo practice (`tests/scripts/appPlugins.test.ts` also inspects Gradle
 *    snippets this way); it blocks **regressions**, and does not pretend to replace device verification —
 *    that layer is verified on device.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeStore } from "../apps/app/src/kv";

const ROOT = resolve(process.cwd());
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), "utf8");

describe("makeStore: forwards calls + never throws", () => {
    it("forwards read / write / remove as-is", async () => {
        const data = new Map<string, string>();
        const backend = {
            read: vi.fn(async (k: string) => data.get(k) ?? null),
            write: vi.fn(async (k: string, v: string) => void data.set(k, v)),
            remove: vi.fn(async (k: string) => void data.delete(k)),
        };
        const s = makeStore(backend);

        await s.write("a", "1");
        expect(await s.read("a")).toBe("1");
        await s.remove("a");
        expect(await s.read("a")).toBeNull();
        expect(backend.write).toHaveBeenCalledWith("a", "1");
        expect(backend.remove).toHaveBeenCalledWith("a");
    });

    it("★ read throws → treated as absent (do not leak the exception to UI)", async () => {
        const s = makeStore({
            read: async () => {
                throw new Error("Keystore unavailable");
            },
            write: async () => {},
            remove: async () => {},
        });
        expect(await s.read("a")).toBeNull();
    });

    it("★ write / remove throws → does not bubble (session continues normally)", async () => {
        const s = makeStore({
            read: async () => null,
            write: async () => {
                throw new Error("Disk full");
            },
            remove: async () => {
                throw new Error("Disk full");
            },
        });
        await expect(s.write("a", "1")).resolves.toBeUndefined();
        await expect(s.remove("a")).resolves.toBeUndefined();
    });
});

describe("wiring: token only goes through secure storage", () => {
    it("storage.ts secret is wired to expo-secure-store", () => {
        const src = read("apps/app/src/storage.ts");
        expect(src).toContain("expo-secure-store");
        expect(src).toMatch(/secret[\s\S]*?SecureStore\.setItemAsync/);
        expect(src).toMatch(/secret[\s\S]*?SecureStore\.getItemAsync/);
        // secret **must not** use the AsyncStorage APIs
        const secretBlock = src.slice(src.indexOf("export const secret"));
        expect(secretBlock).not.toContain("AsyncStorage");
    });

    it("★ all three connection call sites must pass secret (secret is required)", () => {
        const src = read("apps/app/src/App.tsx");
        expect(src).toMatch(/saveConn\(kv,\s*c,\s*secret\)/);
        expect(src).toMatch(/loadConn\(kv,\s*secret\)/);
        expect(src).toMatch(/clearConn\(kv,\s*secret\)/);
    });

    it("shared layer never writes token in plaintext", () => {
        const src = read("packages/ui/src/app/session.ts");
        expect(src).toContain("TOKEN_KEY");
        expect(src).toContain("secret: SecretStore");
        // `saveConn`'s plaintext write may contain only baseUrl
        const save = src.slice(src.indexOf("export async function saveConn"));
        expect(save).toContain("JSON.stringify({ baseUrl: c.baseUrl }");
        expect(save).not.toContain("JSON.stringify(c)");
    });
});
