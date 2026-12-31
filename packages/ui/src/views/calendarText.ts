import type { I18n } from "@quipulo/i18n";
import type { ExternalEvent } from "./host";

/** When an external event lacks a title, add a localized placeholder only at display time (never write it back) */
export function eventDisplayName(event: Pick<ExternalEvent, "name">, i18n: I18n): string {
    return event.name || i18n.t("calendar.untitled");
}

/** Subscription operation errors: structured code → current-language message; unknown errors keep the original detail */
export function calendarErrorMessage(e: unknown, i18n: I18n): string {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "invalid-url") {
        return i18n.t("calendar.error.invalidUrl");
    }
    if (code === "duplicate-url") {
        return i18n.t("calendar.error.duplicateUrl");
    }
    const detail = (e as Error | null)?.message || i18n.t("error.operationFailed");
    return i18n.t("error.actionPrefix", { detail });
}
