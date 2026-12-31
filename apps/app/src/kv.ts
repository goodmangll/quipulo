import type { KeyValueStore } from "@quipulo/ui/app/session";

/**
 * Wrap any "read/write strings" backend in a **never-throws** shell.
 *
 * Why needed: storage calls in the shared layer (`packages/ui`) sit on the **UI path** —
 * when storage is unavailable the right move is "this session carries on, try next launch", not an exception crashing React.
 * Both backends (`AsyncStorage` and `SecureStore`) can be wrapped, and wrapping is pure logic,
 * so it lives alone in this file with **no RN imports**
 * so a Node gate test can cover it (`tests/app-storage.test.ts`).
 */
export function makeStore(backend: KeyValueStore): KeyValueStore {
    return {
        async read(key) {
            try {
                return await backend.read(key);
            } catch {
                return null;
            }
        },
        async write(key, value) {
            try {
                await backend.write(key, value);
            } catch {
                // Failed write only affects next launch; current session carries on
            }
        },
        async remove(key) {
            try {
                await backend.remove(key);
            } catch {
                // Same as above
            }
        },
    };
}
