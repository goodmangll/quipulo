/**
 * Calendar peek card (Outlook-style peek) + read-only card for subscribed events.
 *
 * Clicking a task no longer jumps straight to the SiYuan document: a small card first shows date / list / priority,
 * then offers complete / edit / open document / delete.
 */

import type { I18n } from "@quipulo/i18n";
import type { ExternalEvent } from "./host";
import type { ViewTask } from "./model";
import { addDays, parseDate, toDateStr } from "@quipulo/core/model/date";
import { priorityKey } from "@quipulo/core/model/priority";
import { formatMonthDay } from "@quipulo/i18n";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import { placeMenu } from "../panel/popover";
import { color, font, leading, muted, priorityColor, priorityText, radius, space, surface } from "../theme/tokens";
import { eventDisplayName } from "./calendarText";
import { inboxLabel } from "./model";
import { repeatWord } from "./quickPreview";
import { weekdayShort } from "./timegrid";

export interface PeekAnchor {
    x: number;
    y: number;
}

function placement(anchor: PeekAnchor, width: number, height: number) {
    const vw = typeof window === "undefined" ? 1200 : (window.innerWidth || 1200);
    const vh = typeof window === "undefined" ? 800 : (window.innerHeight || 800);
    return placeMenu({
        trigger: { x: anchor.x, y: anchor.y, w: 0, h: 0 },
        menu: { w: width, h: height },
        viewport: { w: vw, h: vh },
        gap: space.xs,
        margin: space.sm,
    });
}

function useDismiss(onClose: () => void) {
    const rootRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const onDown = (e: MouseEvent): void => {
            if (!rootRef.current?.contains(e.target as Node)) {
                onClose();
            }
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {
                e.preventDefault();
                onClose();
            }
        };
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [onClose]);
    return rootRef;
}

function taskWhen(task: ViewTask, i18n: I18n): string {
    const { t } = i18n;
    if (!task.day) {
        return t("peek.noDate");
    }
    const date = `${task.day.slice(0, 4)}/${Number(task.day.slice(4, 6))}/${Number(task.day.slice(6, 8))}`;
    const dueTime = task.due && task.due.length >= 12 ? `${task.due.slice(8, 10)}:${task.due.slice(10, 12)}` : "";
    const startTime = task.start && task.start.length >= 12 && task.start.slice(0, 8) === task.day
        ? `${task.start.slice(8, 10)}:${task.start.slice(10, 12)}`
        : "";
    let time = t("calendar.allDay");
    if (startTime && dueTime) {
        time = startTime === dueTime ? startTime : `${startTime} – ${dueTime}`;
    } else if (startTime) {
        time = t("peek.fromTime", { time: startTime });
    } else if (dueTime) {
        time = dueTime;
    }
    return t("peek.when", { weekday: weekdayShort(task.day, i18n.locale), date, time });
}

const cardStyle: React.CSSProperties = {
    position: "fixed", zIndex: 38, boxSizing: "border-box", overflow: "hidden",
    background: surface.card, border: `1px solid ${surface.cardBorder}`,
    borderRadius: radius.xl, boxShadow: surface.popoverShadow, fontSize: font.small,
};

const quietButton: React.CSSProperties = {
    border: `1px solid ${surface.cardBorder}`, background: surface.card, color: "inherit",
    cursor: "pointer", fontSize: font.small, padding: `${space.xs}px ${space.sm}px`,
    borderRadius: radius.md,
};

export function TaskPeek({ task, anchor, onClose, onToggleDone, onEdit, onOpenDoc, onDelete }: {
    task: ViewTask;
    anchor: PeekAnchor;
    onClose: () => void;
    onToggleDone: () => void;
    onEdit: () => void;
    onOpenDoc: () => void;
    onDelete: () => void;
}) {
    const i18n = useI18n();
    const { t } = i18n;
    const rootRef = useDismiss(onClose);
    const [confirming, setConfirming] = useState(false);
    const place = placement(anchor, 300, 200);
    const stripe = task.overdue ? color.danger
        : task.priority !== "none" ? priorityColor[task.priority] : color.primaryStrong;
    const meta: string[] = [];
    meta.push(task.list || inboxLabel(i18n));
    if (task.priority !== "none") {
        meta.push(t("quickAdd.priority", { value: t(priorityKey(task.priority)) }));
    }
    if (task.repeat) {
        meta.push(repeatWord(task.repeat, i18n));
    }
    if (task.hasReminder) {
        meta.push(t("peek.reminder"));
    }
    for (const tag of task.tags) {
        meta.push(`#${tag}`);
    }

    return createPortal(
        <div
            ref={rootRef}
            className="quipulo-pop-in"
            data-quipulo-peek={task.id}
            role="dialog"
            aria-label={t("peek.ariaTask", { title: task.title || t("task.untitled") })}
            style={{ ...cardStyle, left: place.left, top: place.top, width: place.width }}
        >
            <div style={{ height: 3, background: stripe }} />
            <div style={{ padding: space.md }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: space.sm }}>
                    <strong style={{ flex: 1, minWidth: 0, fontSize: font.title, fontWeight: 600, wordBreak: "break-word" }}>
                        {task.title || t("list.unnamed")}
                    </strong>
                    <button
                        type="button"
                        data-quipulo-peek-close="1"
                        aria-label={t("peek.close")}
                        onClick={onClose}
                        style={{
                            border: "none", background: "transparent", cursor: "pointer",
                            fontSize: font.base, padding: 0, color: muted.color,
                        }}
                    >
                        ×
                    </button>
                </div>
                <div style={{ marginTop: space.xs, color: muted.color, fontSize: font.small }}>
                    {taskWhen(task, i18n)}
                </div>
                <div style={{ marginTop: space.xs, fontSize: font.micro, color: muted.color, lineHeight: leading.normal }}>
                    {meta.join(" · ")}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: space.xs, marginTop: space.md }}>
                    <button
                        type="button"
                        data-quipulo-peek-done="1"
                        onClick={onToggleDone}
                        style={{
                            ...quietButton, fontWeight: 600,
                            color: task.priority !== "none" ? priorityText[task.priority] : "inherit",
                        }}
                    >
                        {task.done ? t("peek.uncomplete") : t("peek.complete")}
                    </button>
                    <button type="button" data-quipulo-peek-edit="1" onClick={onEdit} style={quietButton}>
                        {t("peek.edit")}
                    </button>
                    <button type="button" data-quipulo-peek-open="1" onClick={onOpenDoc} style={quietButton}>
                        {t("peek.openDoc")}
                    </button>
                    <button
                        type="button"
                        data-quipulo-peek-delete="1"
                        onClick={() => {
                            if (confirming) {
                                onDelete();
                            } else {
                                setConfirming(true);
                            }
                        }}
                        style={{
                            ...quietButton,
                            color: color.dangerText,
                            borderColor: confirming ? color.danger : surface.cardBorder,
                        }}
                    >
                        {confirming ? t("peek.confirmDelete") : t("peek.delete")}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

function eventWhen(ev: ExternalEvent, i18n: I18n): string {
    const { t } = i18n;
    const fmtDay = (day: string): string => formatMonthDay(day, i18n.locale);
    const startDay = ev.start.slice(0, 8);
    let endDay = ev.end.slice(0, 8);
    if (ev.allDay && ev.end.length === 8) {
        const d = parseDate(endDay);
        if (d) {
            endDay = toDateStr(addDays(d, -1));
        }
    }
    const date = startDay === endDay ? fmtDay(startDay) : `${fmtDay(startDay)} – ${fmtDay(endDay)}`;
    if (ev.allDay) {
        return `${date} · ${t("calendar.allDay")}`;
    }
    const startTime = `${ev.start.slice(8, 10)}:${ev.start.slice(10, 12)}`;
    const endTime = ev.end.length >= 12 ? `${ev.end.slice(8, 10)}:${ev.end.slice(10, 12)}` : "";
    return `${date} · ${startTime}${endTime ? ` – ${endTime}` : ""}`;
}

export function EventPeek({ event, calendarName, anchor, onClose }: {
    event: ExternalEvent;
    calendarName: string;
    anchor: PeekAnchor;
    onClose: () => void;
}) {
    const i18n = useI18n();
    const { t } = i18n;
    const rootRef = useDismiss(onClose);
    const place = placement(anchor, 280, 130);
    return createPortal(
        <div
            ref={rootRef}
            className="quipulo-pop-in"
            data-quipulo-peek-event={event.id}
            role="dialog"
            aria-label={t("peek.ariaEvent", { name: eventDisplayName(event, i18n) })}
            style={{ ...cardStyle, left: place.left, top: place.top, width: place.width }}
        >
            <div style={{ height: 3, background: event.color }} />
            <div style={{ padding: space.md }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: space.sm }}>
                    <strong style={{ flex: 1, minWidth: 0, fontSize: font.base, fontWeight: 600, wordBreak: "break-word" }}>
                        {eventDisplayName(event, i18n)}
                    </strong>
                    <button
                        type="button"
                        data-quipulo-peek-close="1"
                        aria-label={t("peek.close")}
                        onClick={onClose}
                        style={{
                            border: "none", background: "transparent", cursor: "pointer",
                            fontSize: font.base, padding: 0, color: muted.color,
                        }}
                    >
                        ×
                    </button>
                </div>
                <div style={{ marginTop: space.xs, fontSize: font.small, color: muted.color }}>
                    {eventWhen(event, i18n)}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: space.xs, marginTop: space.sm, fontSize: font.micro, color: muted.color }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: event.color }} />
                    <span>{calendarName || t("calendar.defaultSubscription")} · {t("peek.readOnly")}</span>
                </div>
            </div>
        </div>,
        document.body,
    );
}
