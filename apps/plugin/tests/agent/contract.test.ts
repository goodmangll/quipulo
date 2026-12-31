import { describe, expect, it } from "vitest";
import { READ_CAPABILITY, WRITE_CAPABILITY } from "../../src/agent/capabilities";
import {
    CREATE_KEYS, GET_KEYS, ID_ACTION_KEYS, LIST_KEYS, LIST_LISTS_KEYS, READ_ACTIONS, UPDATE_KEYS, WRITE_ACTIONS,
} from "../../src/agent/input";

function propertyNames(capability: typeof READ_CAPABILITY | typeof WRITE_CAPABILITY): string[] {
    return Object.keys((capability.inputSchema.properties ?? {})).sort();
}

describe("capability schemas match handler validation contracts", () => {
    it("read schema exposes exactly the keys accepted by list/get/list_lists", () => {
        const expected = [...new Set([...LIST_KEYS, ...GET_KEYS, ...LIST_LISTS_KEYS])].sort();
        expect(propertyNames(READ_CAPABILITY)).toEqual(expected);
        const action = (READ_CAPABILITY.inputSchema.properties as Record<string, { enum?: string[] }>).action;
        expect(action.enum).toEqual([...READ_ACTIONS]);
        expect(READ_CAPABILITY.inputSchema.additionalProperties).toBe(false);
        expect(Object.keys(READ_CAPABILITY.actionEffects ?? {}).sort()).toEqual([...READ_ACTIONS].sort());
    });

    it("write schema exposes exactly the keys accepted by create/update/complete/reopen", () => {
        const expected = [...new Set([...CREATE_KEYS, ...UPDATE_KEYS, ...ID_ACTION_KEYS])].sort();
        expect(propertyNames(WRITE_CAPABILITY)).toEqual(expected);
        const action = (WRITE_CAPABILITY.inputSchema.properties as Record<string, { enum?: string[] }>).action;
        expect(action.enum).toEqual([...WRITE_ACTIONS]);
        expect(WRITE_CAPABILITY.inputSchema.additionalProperties).toBe(false);
        expect(Object.keys(WRITE_CAPABILITY.actionEffects ?? {}).sort()).toEqual([...WRITE_ACTIONS].sort());
    });

    it("declares matching list offset limits and read/write effect flags", () => {
        const offset = (READ_CAPABILITY.inputSchema.properties as Record<string, { minimum?: number; maximum?: number }>).offset;
        expect(offset).toMatchObject({ minimum: 0, maximum: 1_000_000 });
        expect(READ_CAPABILITY.effects).toEqual({ localRead: true });
        expect(WRITE_CAPABILITY.effects).toEqual({ localWrite: true });
        for (const effects of Object.values(READ_CAPABILITY.actionEffects ?? {})) {
            expect(effects).toEqual({ localRead: true });
        }
        for (const effects of Object.values(WRITE_CAPABILITY.actionEffects ?? {})) {
            expect(effects).toEqual({ localWrite: true });
        }
    });
});
