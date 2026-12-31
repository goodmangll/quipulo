/**
 * Priority: stores only 1 / 2 / 3, empty = none.
 *
 * Uses 1/2/3 rather than 5/3/1/0: it must be typeable by hand in the block attribute
 * panel and directly ordered in SQL, and "smaller = higher" is the simplest intuition.
 */

export const PRIORITY = {
    high: "high",
    medium: "medium",
    low: "low",
    none: "none",
} as const;

export type Priority = (typeof PRIORITY)[keyof typeof PRIORITY];

const ATTR_BY_PRIORITY: Record<Priority, string | null> = {
    high: "1",
    medium: "2",
    low: "3",
    none: null,
};

const PRIORITY_BY_ATTR: Record<string, Priority> = {
    1: "high",
    2: "medium",
    3: "low",
};

/** Attribute value -> priority level; any invalid/empty value maps to none */
export function parsePriority(attr: string | null | undefined): Priority {
    if (typeof attr !== "string") {
        return "none";
    }
    return PRIORITY_BY_ATTR[attr.trim()] ?? "none";
}

/** Priority level -> attribute value; none returns null so callers delete the attribute */
export function priorityAttr(p: Priority): string | null {
    return ATTR_BY_PRIORITY[p] ?? null;
}

/** i18n catalog key (desktop UI use; returns only the key, no UI catalog dependency) */
export function priorityKey(p: Priority): "priority.high" | "priority.medium" | "priority.low" | "priority.none" {
    switch (p) {
        case "high":
            return "priority.high";
        case "medium":
            return "priority.medium";
        case "low":
            return "priority.low";
        case "none":
            return "priority.none";
    }
}

/** Chinese display name for the mobile App; desktop UI uses priorityKey + i18n.t */
// i18n-exempt: App-compatible default Chinese labels
export function priorityLabel(p: Priority): string {
    switch (p) {
        case "high":
            return "高";
        case "medium":
            return "中";
        case "low":
            return "低";
        case "none":
            return "无";
    }
}
