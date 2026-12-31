/**
 * **Summary text** for the panel — pure formatting, fully unit-testable.
 *
 * Why a separate layer: after reworking the panel into "a row of pills showing only current values",
 * decisions like "Today / Tomorrow / Sep 25 09:00", "Every other week", "Reminder 2"
 * were leaking out of JSX. Moving them here leaves components to render only, with unit tests guarding the wording.
 */

import type { Priority } from "@quipulo/core/model/priority";
import type { I18n } from "@quipulo/i18n";
import { addDays, parseDate, toDateStr } from "@quipulo/core/model/date";
import { priorityKey } from "@quipulo/core/model/priority";
import { parseRule } from "@quipulo/core/model/repeat";
import { formatMonthDay, zhI18n } from "@quipulo/i18n";

/** Date summary: `Today` / `Tomorrow` / `Day after tomorrow` / `Sep 25`, appended with ` 09:00` if timed. Empty → null. */
export function dueSummary(due: string | undefined, today: string, i18n: I18n = zhI18n): string | null {
    const v = (due ?? "").trim();
    if (!v) {
        return null;
    }
    const day = v.slice(0, 8);
    let label = formatMonthDay(day, i18n.locale);
    const base = parseDate(today);
    if (base) {
        // Relative words only for the next three days; absolute dates read better further out
        const rel: Record<string, string> = {
            [toDateStr(base)]: i18n.t("list.today"),
            [toDateStr(addDays(base, 1))]: i18n.t("list.tomorrow"),
            [toDateStr(addDays(base, 2))]: i18n.t("list.dayAfter"),
        };
        label = rel[day] ?? label;
    }
    return v.length >= 12 ? `${label} ${v.slice(8, 10)}:${v.slice(10, 12)}` : label;
}

/** Priority summary: all four levels have text ("None" is also a current level, so never return empty) */
export function prioritySummary(p: Priority, i18n: I18n = zhI18n): string {
    return i18n.t(priorityKey(p));
}

const WORKDAYS = ["MO", "TU", "WE", "TH", "FR"];

/** Recurrence summary: `Daily` / `Every other week` / `Last day of month`…; no rule → null. */
export function repeatSummary(repeat: string | undefined, i18n: I18n = zhI18n): string | null {
    const rule = parseRule(repeat ?? "");
    if (!rule) {
        return null;
    }
    if (rule.freq === "DAILY") {
        return rule.interval > 1
            ? i18n.t("repeat.everyDays", { count: rule.interval })
            : i18n.t("repeat.preset.daily");
    }
    if (rule.freq === "WEEKLY") {
        const days = rule.byDay ?? [];
        if (WORKDAYS.every(d => days.includes(d)) && days.length === WORKDAYS.length) {
            return i18n.t("repeat.preset.workday");
        }
        if (days.length === 2 && days.includes("SA") && days.includes("SU")) {
            return i18n.t("repeat.preset.weekend");
        }
        return rule.interval > 1 ? i18n.t("repeat.everyWeek") : i18n.t("repeat.preset.weekly");
    }
    if (rule.freq === "MONTHLY") {
        return (rule.byMonthDay ?? []).includes(-1) ? i18n.t("repeat.preset.monthEnd") : i18n.t("repeat.preset.monthly");
    }
    return i18n.t("repeat.preset.yearly");
}

/** Reminder summary: `Reminder 2`; none → null. */
export function remindSummary(count: number, i18n: I18n = zhI18n): string | null {
    return count > 0 ? i18n.tp("reminder.count", count, { count }) : null;
}

/** List summary: list name; empty → null. */
export function listSummary(list: string | undefined): string | null {
    const v = (list ?? "").trim();
    return v || null;
}
