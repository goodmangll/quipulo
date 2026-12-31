import type { Locale } from "@quipulo/i18n";
import type { CalPrefs } from "./host";

export interface CalendarCulture {
    showLunar: boolean;
    showHoliday: boolean;
}

/** Lunar dates and Chinese holidays are data specific to the Chinese calendar; non-Chinese locales never show them or change saved preferences */
export function calendarCulture(prefs: Pick<CalPrefs, "showLunar" | "showHoliday">, locale: Locale): CalendarCulture {
    const zh = locale === "zh_CN";
    return {
        showLunar: zh && prefs.showLunar,
        showHoliday: zh && prefs.showHoliday,
    };
}
