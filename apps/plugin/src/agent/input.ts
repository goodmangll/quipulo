/**
 * Input validation for Agent tools.
 *
 * JSON Schema catches type errors in SiYuan, but handlers still validate every field
 * because they are also called directly in tests and because business rules (valid dates,
 * strict allowed keys, clear semantics) are not expressible in a compact schema.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { Priority } from "@quipulo/core/model/priority";
import type { PresetId } from "@quipulo/core/model/repeat";
import { ATTR } from "@quipulo/core/model/attrs";
import { priorityAttr } from "@quipulo/core/model/priority";
import { shiftedRemindValue } from "@quipulo/core/model/remind";
import { parseDateOnlyInput, parseIsoInput } from "./dates";
import { fail } from "./errors";
import { isRepeatPreset, REPEAT_PRESET_IDS, repeatRuleFromPreset } from "./repeat";

export type TaskStatusFilter = "open" | "done" | "abandoned" | "all";

export interface ListFilters {
    status: TaskStatusFilter;
    /** Present only when the filter was supplied; "" selects Inbox (no list) */
    listName?: string;
    priority?: Priority;
    /** Internal `yyyyMMdd` bounds, inclusive */
    dueFrom?: string;
    dueTo?: string;
    unscheduled: boolean;
    limit: number;
    offset: number;
}

export interface ExistingDates {
    due: string | null;
    start: string | null;
    remind?: string;
}

export interface UpdateFields {
    title?: string;
    attrsPatch: Record<string, string>;
    touchedKeys: string[];
}

export const READ_ACTIONS = ["list", "get", "list_lists"] as const;
export const WRITE_ACTIONS = ["create", "update", "complete", "reopen"] as const;

export const LIST_KEYS = ["action", "status", "listName", "priority", "dueFrom", "dueTo", "unscheduled", "limit", "offset"];
export const GET_KEYS = ["action", "id", "includeBody"];
export const LIST_LISTS_KEYS = ["action"];
export const CREATE_KEYS = ["action", "title", "due", "start", "priority", "listName", "tags", "repeat"];
export const UPDATE_KEYS = ["action", "id", "title", "due", "start", "priority", "listName", "tags", "repeat"];
export const ID_ACTION_KEYS = ["action", "id"];

// goja lacks Object.hasOwn in the runtime versions we target
// eslint-disable-next-line e18e/prefer-object-has-own
const has = (o: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

export function asObject(value: unknown): Record<string, unknown> {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        fail("invalid_input", "Arguments must be a JSON object");
    }
    return value as Record<string, unknown>;
}

export function assertAllowedKeys(input: Record<string, unknown>, allowed: readonly string[], action: string): void {
    for (const key of Object.keys(input)) {
        if (!allowed.includes(key)) {
            fail("invalid_input", `Unknown field "${key}" for action "${action}"`, `Allowed fields: ${allowed.join(", ")}`);
        }
    }
}

export function requireAction(input: Record<string, unknown>, kind: "read" | "write"): string {
    const raw = input.action;
    const allowed: readonly string[] = kind === "read" ? READ_ACTIONS : WRITE_ACTIONS;
    if (typeof raw !== "string" || !raw.trim()) {
        fail("invalid_input", "action is required", `Allowed actions: ${allowed.join(", ")}`);
    }
    const action = raw.trim();
    if (!allowed.includes(action)) {
        fail("invalid_input", `Unknown action "${action}"`, `Allowed actions: ${allowed.join(", ")}`);
    }
    return action;
}

export function parseTaskId(value: unknown, field = "id"): string {
    if (typeof value !== "string") {
        fail("invalid_input", `${field} must be a task document id string`);
    }
    const id = value.trim();
    if (!/^[\w-]{4,64}$/.test(id)) {
        fail("invalid_input", `${field} is not a valid task document id`, "Use a task id returned by action=\"list\" or action=\"get\"");
    }
    return id;
}

function parseEnum<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
    if (typeof value !== "string" || !allowed.includes(value as T)) {
        fail("invalid_input", `${field} must be one of: ${allowed.join(", ")}`, `Received ${JSON.stringify(value)}`);
    }
    return value as T;
}

function optionalInteger(value: unknown, field: string, fallback: number, min: number, max: number): number {
    if (value === undefined) {
        return fallback;
    }
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
        fail("invalid_input", `${field} must be an integer between ${min} and ${max}`, `Received ${JSON.stringify(value)}`);
    }
    return value;
}

function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
    if (value === undefined) {
        return fallback;
    }
    if (typeof value !== "boolean") {
        fail("invalid_input", `${field} must be a boolean`);
    }
    return value;
}

function hasControlChars(value: string): boolean {
    for (let i = 0; i < value.length; i += 1) {
        if (value.charCodeAt(i) < 0x20) {
            return true;
        }
    }
    return false;
}

function parseTitle(value: unknown): string {
    if (typeof value !== "string") {
        fail("invalid_input", "title must be a non-empty string");
    }
    const title = value.trim();
    if (!title) {
        fail("invalid_input", "title must not be empty");
    }
    if (hasControlChars(title)) {
        fail("invalid_input", "title must not contain control characters or newlines");
    }
    if (title.length > 500) {
        fail("invalid_input", "title is too long (max 500 characters)");
    }
    return title;
}

/** List names are free text; empty string means Inbox (not assigned to a list) */
function parseListName(value: unknown, field: string): string {
    if (typeof value !== "string") {
        fail("invalid_input", `${field} must be a string or null`);
    }
    const name = value.trim();
    if (!name) {
        return "";
    }
    if (hasControlChars(name)) {
        fail("invalid_input", `${field} must not contain control characters or newlines`);
    }
    if (name.length > 200) {
        fail("invalid_input", `${field} is too long (max 200 characters)`);
    }
    return name;
}

function parseTags(value: unknown): string[] {
    if (!Array.isArray(value)) {
        fail("invalid_input", "tags must be an array of strings");
    }
    const out: string[] = [];
    for (const item of value) {
        if (typeof item !== "string") {
            fail("invalid_input", "tags must contain only strings");
        }
        const tag = item.trim().replace(/^#+/, "").trim();
        if (!tag) {
            fail("invalid_input", "tags must not contain empty values");
        }
        if (hasControlChars(tag) || /[,\n\r]/.test(tag)) {
            fail("invalid_input", `Tag ${JSON.stringify(item)} must not contain control characters, commas, or newlines`);
        }
        if (tag.length > 100) {
            fail("invalid_input", "Each tag must be at most 100 characters");
        }
        if (!out.includes(tag)) {
            out.push(tag);
        }
    }
    if (out.length > 50) {
        fail("invalid_input", "tags must contain at most 50 entries");
    }
    return out;
}

function parseRepeatPreset(value: unknown): PresetId {
    if (typeof value !== "string" || !isRepeatPreset(value)) {
        fail("invalid_input", `repeat must be one of: ${REPEAT_PRESET_IDS.join(", ")} or null`);
    }
    return value;
}

function parsePriority(value: unknown): Priority {
    return parseEnum(value, "priority", ["high", "medium", "low", "none"] as const);
}

export function parseListInput(input: Record<string, unknown>): ListFilters {
    assertAllowedKeys(input, LIST_KEYS, "list");
    const status = input.status === undefined ? "open" : parseEnum(input.status, "status", ["open", "done", "abandoned", "all"] as const);
    let listName: string | undefined;
    if (input.listName !== undefined) {
        if (input.listName === null) {
            fail("invalid_input", "listName must be a string", "Use \"\" for Inbox or omit listName to skip list filtering");
        }
        listName = parseListName(input.listName, "listName");
    }
    const priority = input.priority === undefined ? undefined : parsePriority(input.priority);
    const dueFrom = input.dueFrom === undefined ? undefined : parseDateOnlyInput(input.dueFrom, "dueFrom");
    const dueTo = input.dueTo === undefined ? undefined : parseDateOnlyInput(input.dueTo, "dueTo");
    if (dueFrom && dueTo && dueFrom > dueTo) {
        fail("invalid_input", "dueFrom must not be later than dueTo");
    }
    const unscheduled = optionalBoolean(input.unscheduled, "unscheduled", false);
    if (unscheduled && (dueFrom || dueTo)) {
        fail("invalid_input", "unscheduled=true cannot be combined with dueFrom or dueTo");
    }
    return {
        status,
        ...(listName === undefined ? {} : { listName }),
        ...(priority === undefined ? {} : { priority }),
        ...(dueFrom === undefined ? {} : { dueFrom }),
        ...(dueTo === undefined ? {} : { dueTo }),
        unscheduled,
        limit: optionalInteger(input.limit, "limit", 20, 1, 100),
        offset: optionalInteger(input.offset, "offset", 0, 0, 1_000_000),
    };
}

export function parseGetInput(input: Record<string, unknown>): { id: string; includeBody: boolean } {
    assertAllowedKeys(input, GET_KEYS, "get");
    return {
        id: parseTaskId(input.id),
        includeBody: optionalBoolean(input.includeBody, "includeBody", false),
    };
}

export function parseListListsInput(input: Record<string, unknown>): void {
    assertAllowedKeys(input, LIST_LISTS_KEYS, "list_lists");
}

export function parseCreateInput(input: Record<string, unknown>, now: Date): NewTask {
    assertAllowedKeys(input, CREATE_KEYS, "create");
    const title = parseTitle(input.title);
    const due = input.due === undefined || input.due === null ? null : parseIsoInput(input.due, "due");
    const start = input.start === undefined || input.start === null ? null : parseIsoInput(input.start, "start");
    const priority = input.priority === undefined ? undefined : parsePriority(input.priority);
    const list = input.listName === undefined || input.listName === null ? undefined : parseListName(input.listName, "listName") || undefined;
    const tags = input.tags === undefined ? [] : parseTags(input.tags);
    const repeat = input.repeat === undefined || input.repeat === null
        ? undefined
        : repeatRuleFromPreset(parseRepeatPreset(input.repeat), due, now);
    return {
        title,
        due,
        start,
        ...(priority === undefined ? {} : { priority }),
        ...(list === undefined ? {} : { list }),
        ...(repeat === undefined ? {} : { repeat }),
        tags,
    };
}

export function assertUpdateShape(input: Record<string, unknown>): string {
    assertAllowedKeys(input, UPDATE_KEYS, "update");
    return parseTaskId(input.id);
}

export function parseUpdateFields(
    input: Record<string, unknown>,
    existing: ExistingDates,
    now: Date,
): UpdateFields {
    const hasTitle = has(input, "title");
    const hasDue = has(input, "due");
    const hasStart = has(input, "start");
    const hasPriority = has(input, "priority");
    const hasList = has(input, "listName");
    const hasTags = has(input, "tags");
    const hasRepeat = has(input, "repeat");
    if (!hasTitle && !hasDue && !hasStart && !hasPriority && !hasList && !hasTags && !hasRepeat) {
        fail("invalid_input", "update requires at least one field to change", "Provide title, due, start, priority, listName, tags, or repeat");
    }

    const patch: Record<string, string> = {};
    let title: string | undefined;
    let effectiveDue = existing.due;

    if (hasTitle) {
        title = parseTitle(input.title);
    }
    if (hasDue) {
        const due = input.due === null ? null : parseIsoInput(input.due, "due");
        patch[ATTR.due] = due ?? "";
        const shiftedRemind = shiftedRemindValue(existing.remind, existing.due, due ?? "");
        if (shiftedRemind !== undefined) {
            patch[ATTR.remind] = shiftedRemind;
        }
        effectiveDue = due;
    }
    if (hasStart) {
        const start = input.start === null ? null : parseIsoInput(input.start, "start");
        patch[ATTR.start] = start ?? "";
    }
    if (hasPriority) {
        const priority = parsePriority(input.priority);
        patch[ATTR.pri] = priorityAttr(priority) ?? "";
    }
    if (hasList) {
        const listName = input.listName === null ? "" : parseListName(input.listName, "listName");
        patch[ATTR.list] = listName;
    }
    if (hasTags) {
        patch.tags = parseTags(input.tags).join(",");
    }
    if (hasRepeat) {
        if (input.repeat === null) {
            patch[ATTR.repeat] = "";
        } else {
            const preset = parseRepeatPreset(input.repeat);
            patch[ATTR.repeat] = repeatRuleFromPreset(preset, effectiveDue, now);
        }
    }

    return {
        ...(title === undefined ? {} : { title }),
        attrsPatch: patch,
        touchedKeys: Object.keys(patch),
    };
}

export { parsePriority, parseTags, parseTitle };
