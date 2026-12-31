/**
 * Wiring for the two storage injection points (only place on the host side).
 *
 * | purpose | backend | stores |
 * |---|---|---|
 * | `store`  | `AsyncStorage` (app-private dir, **plaintext**) | non-sensitive fields (`baseUrl`) |
 * | `secret` | `expo-secure-store` (Android Keystore / iOS Keychain backed) | **token** |
 *
 * The shared layer (`packages/ui/app/session.ts`) only knows "read/write strings", so this is just wiring;
 * the "never throws" wrapper lives in `kv.ts` (pure logic, unit-tested).
 *
 * ⚠️ When changing the `secret` backend: `SecureStore` on Android is
 * `EncryptedSharedPreferences` (key held by Keystore, never leaves the secure hardware boundary),
 * and **old values are unreadable after reinstalling** — that is correct for tokens;
 * don't work around it with "if unreadable, fall back to plaintext".
 */
import type { KeyValueStore } from "@quipulo/ui/app/session";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { makeStore } from "./kv";

/** Plaintext storage: non-sensitive fields */
export const store: KeyValueStore = makeStore({
    read: async key => AsyncStorage.getItem(key),
    write: async (key, value) => AsyncStorage.setItem(key, value),
    remove: async key => AsyncStorage.removeItem(key),
});

/** Secure storage: token */
export const secret: KeyValueStore = makeStore({
    read: async key => SecureStore.getItemAsync(key),
    write: async (key, value) => SecureStore.setItemAsync(key, value),
    remove: async key => SecureStore.deleteItemAsync(key),
});
