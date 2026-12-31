/**
 * Human-readable dates — shared by preview chips and quick input.
 *
 * ## One hard requirement: **this is also the format written back**
 *
 * The quick-input "one line" is **prefilled with the current value**, and deleting a segment means "I don't want this field".
 * So display and write-back must use the same wording; otherwise "shows Jan 1, parses as next year" becomes
 * self-contradictory — and the cost is quietly pushing an overdue task the user never touched forward by a year.
 *
 * Year rules (all three required):
 *   today / tomorrow / day after tomorrow → relative words;
 *   same year and not past → `M/D`;
 *   otherwise (cross-year **or overdue**) → `YYYY/M/D`.
 */

import type { QuickAdd } from "@quipulo/core/model/quickAdd";
import type { I18n } from "@quipulo/i18n";
import { dayAfterTomorrow, parseDate, toDateStr, today, tomorrow } from "@quipulo/core/model/date";
import { priorityKey } from "@quipulo/core/model/priority";
import { wordForRule } from "@quipulo/core/model/repeat";
import { formatMonthDay, formatMonthDayYear, zhI18n } from "@quipulo/i18n";

export function describeDue(due: string, now: Date, i18n: I18n = zhI18n): string {
    const day = due.slice(0, 8);
    const clock = due.length >= 12 ? `${due.slice(8, 10)}:${due.slice(10, 12)}` : "";
    const base = now;
    const rel: Record<string, string> = {
        [toDateStr(today(base))]: i18n.t("list.today"),
        [toDateStr(tomorrow(base))]: i18n.t("list.tomorrow"),
        [toDateStr(dayAfterTomorrow(base))]: i18n.t("list.dayAfter"),
    };
    let label = rel[day];
    if (!label) {
        const nowStr = toDateStr(base);
        const sameYear = day.slice(0, 4) === nowStr.slice(0, 4);
        const word = formatMonthDay(day, i18n.locale);
        label = sameYear && day >= nowStr ? word : formatMonthDayYear(day, i18n.locale);
    }
    return clock ? `${label} ${clock}` : label;
}

/** `yyyyMMdd[HHmm]` → human-readable text (`today` is `yyyyMMdd`, coexisting with the Date version of describeDue) */
export function dueSummary(due: string | null, today8: string, i18n: I18n = zhI18n): string {
    if (!due) {
        return "";
    }
    const base = parseDate(today8);
    return base ? describeDue(due, base, i18n) : due;
}

/**
 * One line of "what was recognized" shown under the title input in the unified creation dialog
 * (list and calendar use the same component), keeping the list and calendar previews in sync.
 */
export function previewLine(q: QuickAdd, today8: string, fallbackDue: string | null, i18n: I18n = zhI18n): string {
    const parts: string[] = [];
    const due = q.due ?? fallbackDue;
    if (due) {
        parts.push(dueSummary(due, today8, i18n));
    }
    if (q.priority && q.priority !== "none") {
        parts.push(i18n.t("quickAdd.priority", { value: i18n.t(priorityKey(q.priority)) }));
    }
    if (q.list) {
        parts.push(q.list);
    }
    if (q.repeat) {
        parts.push(repeatWord(q.repeat, i18n));
    }
    for (const tag of q.tags ?? []) {
        parts.push(`#${tag}`);
    }
    return parts.join(" · ");
}

/**
 * RRULE → word.
 *
 * ★ Implemented in core (`wordForRule`), **shared** with quick-note's `^repeat` —
 * these two used to have separate tables, and updating one but not the other produced "input writes A, preview shows B".
 * When it can't compress to one word (with COUNT / EXDATE, etc.), prints "Repeat".
 */
export function repeatWord(rule: string, i18n: I18n = zhI18n): string {
    return wordForRule(rule, i18n.locale) ?? i18n.t("repeat.custom");
}
