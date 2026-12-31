/**
 * Capability metadata and JSON Schemas exposed to SiYuan's Agent/MCP registry.
 *
 * Read and write are separate capabilities so SiYuan's per-capability exposure policy
 * (Agent and MCP scopes) can grant read-only access without exposing mutations.
 */

import type { AgentCapabilityConfig } from "./types";
import { REPEAT_PRESET_IDS } from "./repeat";

const DATE_FIELD_DESCRIPTION = "ISO local time: YYYY-MM-DD or YYYY-MM-DDTHH:mm (workspace local time, no timezone suffix).";

export const READ_CAPABILITY: AgentCapabilityConfig = {
    title: "Quipulo tasks (read)",
    description: [
        "Read Quipulo task data from SiYuan. Tasks are SiYuan documents marked as Quipulo tasks;",
        "lists are task labels, not notebooks. Use action=list for compact filtered task rows,",
        "action=get for one task's details (optionally its Markdown body), and action=list_lists",
        "for distinct list names with open-task counts. Dates are workspace-local YYYY-MM-DD or",
        "YYYY-MM-DDTHH:mm. Read-only; it never modifies documents.",
    ].join(" "),
    inputSchema: {
        type: "object",
        properties: {
            action: {
                type: "string",
                enum: ["list", "get", "list_lists"],
                description: "Operation to perform.",
            },
            status: {
                type: "string",
                enum: ["open", "done", "abandoned", "all"],
                description: "list: filter by task status (default open).",
            },
            listName: {
                type: "string",
                description: "list: exact list name filter. Use \"\" for Inbox (tasks with no list); omit to skip list filtering.",
            },
            priority: {
                type: "string",
                enum: ["high", "medium", "low", "none"],
                description: "list: filter by priority.",
            },
            dueFrom: {
                type: "string",
                description: "list: inclusive lower bound on the due date, YYYY-MM-DD (time-of-day ignored).",
            },
            dueTo: {
                type: "string",
                description: "list: inclusive upper bound on the due date, YYYY-MM-DD (time-of-day ignored).",
            },
            unscheduled: {
                type: "boolean",
                description: "list: true returns only tasks without a due date; cannot be combined with dueFrom/dueTo.",
            },
            limit: {
                type: "integer",
                minimum: 1,
                maximum: 100,
                description: "list: page size (default 20, max 100).",
            },
            offset: {
                type: "integer",
                minimum: 0,
                maximum: 1_000_000,
                description: "list: zero-based page offset (default 0).",
            },
            id: {
                type: "string",
                description: "get: task document id.",
            },
            includeBody: {
                type: "boolean",
                description: "get: include the task document body as Markdown (default false).",
            },
        },
        required: ["action"],
        additionalProperties: false,
    },
    effects: { localRead: true },
    actionEffects: {
        list: { localRead: true },
        get: { localRead: true },
        list_lists: { localRead: true },
    },
};

export const WRITE_CAPABILITY: AgentCapabilityConfig = {
    title: "Quipulo tasks (write)",
    description: [
        "Modify Quipulo tasks. Only registered when agent writes are enabled in Quipulo settings.",
        "Use Quipulo tasks (read) to find task ids. action=create creates a task in the configured",
        "default location; action=update patches supplied fields (null clears due, start, listName,",
        "and repeat; tags:[] clears tags; priority none clears priority); action=complete marks a",
        "task done and generates the next repeating instance when applicable; action=reopen clears",
        "completion. complete and reopen are idempotent. No delete action is provided. Dates are",
        "workspace-local YYYY-MM-DD or YYYY-MM-DDTHH:mm. Repeat uses product presets and is",
        "anchored to the due date when present.",
    ].join(" "),
    inputSchema: {
        type: "object",
        properties: {
            action: {
                type: "string",
                enum: ["create", "update", "complete", "reopen"],
                description: "Operation to perform.",
            },
            id: {
                type: "string",
                description: "update/complete/reopen: task document id.",
            },
            title: {
                type: "string",
                description: "create/update: non-empty task title.",
            },
            due: {
                anyOf: [{ type: "string" }, { type: "null" }],
                description: `create/update: due date/time. ${DATE_FIELD_DESCRIPTION} On update, null clears it.`,
            },
            start: {
                anyOf: [{ type: "string" }, { type: "null" }],
                description: `create/update: start date/time. ${DATE_FIELD_DESCRIPTION} On update, null clears it.`,
            },
            priority: {
                type: "string",
                enum: ["high", "medium", "low", "none"],
                description: "create/update: priority. On update, none clears it.",
            },
            listName: {
                anyOf: [{ type: "string" }, { type: "null" }],
                description: "create/update: list name. Omit or use null/\"\" for Inbox. On update, null or \"\" removes the task from its list.",
            },
            tags: {
                type: "array",
                items: { type: "string" },
                description: "create/update: SiYuan tag names without leading #. On update, [] clears tags.",
            },
            repeat: {
                anyOf: [
                    { type: "string", enum: REPEAT_PRESET_IDS },
                    { type: "null" },
                ],
                description: "create/update: repeat preset. On update, null clears repetition. Presets are anchored to the due date when present, otherwise today.",
            },
        },
        required: ["action"],
        additionalProperties: false,
    },
    effects: { localWrite: true },
    actionEffects: {
        create: { localWrite: true },
        update: { localWrite: true },
        complete: { localWrite: true },
        reopen: { localWrite: true },
    },
};
