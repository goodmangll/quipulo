/**
 * Repeat-preset conversion for Agent tools.
 *
 * Agents use product-facing preset ids (daily, weekly, ...); the stored attribute remains
 * an RRULE string. Preset detection is shape-based (via the same core lookup the read-side UI
 * uses), so moving a task's due date does not turn a preset rule into "custom".
 */

import type { PresetId } from "@quipulo/core/model/repeat";
import { parseDate } from "@quipulo/core/model/date";
import { fromPreset, parseRule, PRESETS, wordForRule } from "@quipulo/core/model/repeat";

export const REPEAT_PRESET_IDS: PresetId[] = PRESETS.map(preset => preset.id);

const WORD_TO_PRESET: Record<string, PresetId> = {
    "daily": "daily",
    "weekly": "weekly",
    "monthly": "monthly",
    "yearly": "yearly",
    "weekdays": "workday",
    "weekends": "weekend",
    "biweekly": "biweekly",
    "month-end": "monthEnd",
};

export function isRepeatPreset(value: string): value is PresetId {
    return REPEAT_PRESET_IDS.includes(value as PresetId);
}

/** Build the stored RRULE string for a preset, anchored to the due date when present */
export function repeatRuleFromPreset(preset: PresetId, dueInternal: string | null | undefined, now: Date): string {
    const anchor = parseDate(dueInternal ?? undefined) ?? now;
    return fromPreset(preset, anchor);
}

/**
 * Reverse lookup: stored RRULE -> product preset id, "custom" for parsed rules outside the
 * product presets (including rules with COUNT/UNTIL/EXDATE), or null when absent/invalid.
 */
export function repeatPresetOfRule(ruleRaw: string | null | undefined): PresetId | "custom" | null {
    if (!parseRule(ruleRaw)) {
        return null;
    }
    const word = wordForRule(ruleRaw, "en_US");
    if (!word) {
        return "custom";
    }
    return WORD_TO_PRESET[word] ?? "custom";
}
