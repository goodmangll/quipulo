/** Event -> one human-readable line. Both toast and webhook use it so wording stays consistent. */

import type { CoreI18n } from "@quipulo/i18n/core";
import type { RemindEvent } from "./types";
import { createCoreI18n } from "@quipulo/i18n/core";
import { priorityKey } from "../model/priority";

const MAX_TITLE = 60;
const DEFAULT_I18N = createCoreI18n("zh_CN");

export function formatRemindMessage(event: RemindEvent, i18n: CoreI18n = DEFAULT_I18N): string {
    const at = `${event.remindAt.slice(4, 6)}-${event.remindAt.slice(6, 8)} `
        + `${event.remindAt.slice(8, 10)}:${event.remindAt.slice(10, 12)}`;
    const raw = (event.title ?? "").trim().replace(/\s+/g, " ");
    const title = raw.length > MAX_TITLE ? `${raw.slice(0, MAX_TITLE)}…` : raw;
    const pri = event.pri && event.pri !== "none"
        ? i18n.t("reminder.priority", { priority: i18n.t(priorityKey(event.pri)) })
        : "";
    const list = event.list ? `　@${event.list}` : "";
    return i18n.t("reminder.message", { at, title, priority: pri, list });
}

/** Structured payload for webhooks (WeCom/Bark/ServerChan all "POST a JSON") */
export function remindPayload(event: RemindEvent, i18n: CoreI18n = DEFAULT_I18N): Record<string, unknown> {
    return {
        blockId: event.blockId,
        title: event.title,
        remindAt: event.remindAt,
        due: event.due ?? null,
        priority: event.pri ?? "none",
        list: event.list ?? null,
        text: formatRemindMessage(event, i18n),
    };
}
