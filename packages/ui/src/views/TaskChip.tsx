/**
 * A task "chip" in the calendar — the same look across month / week / day views.
 *
 * Job: show at a glance whether a task matters — left color bar = priority, overdue red, checkbox always visible (complete without opening details),
 * time on the right, and trailing ↻ / 🔔 / #tags.
 */

import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import type { ViewTask } from "./model";
import { useI18n } from "../i18n/context";
import { color, font, leading, muted, priorityBg, priorityText, radius, space, surface } from "../theme/tokens";
import { isLocalId } from "./model";

/** `yyyyMMddHHmm` → `HH:mm` */
export function timeOf(due: string | null): string {
    return due && due.length >= 12 ? `${due.slice(8, 10)}:${due.slice(10, 12)}` : "";
}

export function TaskChip({ task, selected, dragging, showTime = false, fill = false, timeText, onOpen, onToggleDone, onSelectToggle, onDragStart, onDragEnd }: {
    task: ViewTask;
    selected: boolean;
    dragging: boolean;
    /** Whether to show the time on the right (week/day time grids already show it; hidden by default) */
    showTime?: boolean;
    /** Render as a "block" in the time grid: fill the outer time block's height */
    fill?: boolean;
    /** Explicit time text (e.g. `14:00–15:00`); defaults to start/due time */
    timeText?: string;
    onOpen: (e: ReactMouseEvent<HTMLElement>) => void;
    onToggleDone: () => void;
    /** Ctrl/⌘ click selection; omitted = this view doesn't support multi-select */
    onSelectToggle?: () => void;
    onDragStart: (e: ReactDragEvent) => void;
    onDragEnd: () => void;
}) {
    const { t } = useI18n();
    const startTime = task.start && task.start.length >= 12 && task.start.slice(0, 8) === task.day ? timeOf(task.start) : "";
    const time = timeText ?? (startTime || timeOf(task.due));
    const local = isLocalId(task.id); // Local placeholder row: display only; toggle/click/drag unlock once the kernel id arrives
    // The three sources are "possibly empty string / boolean / boolean" — convert explicitly so meta doesn't become string | boolean
    const meta = Boolean(task.repeat) || task.hasReminder || task.tags.length > 0;
    return (
        <div
            draggable={!local}
            role="button"
            tabIndex={local ? -1 : 0}
            aria-label={task.title || t("task.untitled")}
            data-quipulo-card={task.id}
            data-quipulo-selected={selected ? "1" : undefined}
            data-overdue={task.overdue ? "1" : undefined}
            data-quipulo-repeat={task.repeat ? "1" : undefined}
            data-quipulo-remind={task.hasReminder ? "1" : undefined}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onKeyDown={(e: ReactKeyboardEvent<HTMLDivElement>) => {
                if (e.target !== e.currentTarget) {
                    return;
                }
                if (e.key !== "Enter" && e.key !== " ") {
                    return;
                }
                e.preventDefault();
                if (local) {
                    return;
                }
                if (e.ctrlKey || e.metaKey) {
                    onSelectToggle?.();
                    return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                onOpen({
                    clientX: rect.left + rect.width / 2,
                    clientY: rect.bottom,
                    stopPropagation: () => undefined,
                    preventDefault: () => undefined,
                    ctrlKey: false,
                    metaKey: false,
                } as unknown as ReactMouseEvent<HTMLElement>);
            }}
            onDoubleClick={e => e.stopPropagation()}
            onClick={(e) => {
                e.stopPropagation();
                if (local) {
                    return;
                }
                if ((e.ctrlKey || e.metaKey) && onSelectToggle) {
                    onSelectToggle();
                    return;
                }
                onOpen(e);
            }}
            style={{
                display: "flex", alignItems: fill ? "flex-start" : "center", gap: space.xs,
                height: fill ? "100%" : undefined, boxSizing: "border-box",
                fontSize: font.micro, lineHeight: leading.normal, padding: fill ? `${space.hair}px ${space.sm}px` : `0 ${space.sm}px`,
                marginTop: fill ? 0 : space.hair,
                borderRadius: radius.sm, cursor: local ? "default" : "grab",
                pointerEvents: local ? "none" : undefined,
                background: selected ? "var(--b3-theme-primary-lightest, var(--b3-list-hover))"
                    : task.overdue ? surface.chipDangerBg
                        : task.priority !== "none" ? priorityBg[task.priority] : surface.chipNeutralBg,
                color: task.overdue ? color.dangerText
                    : task.priority !== "none" ? priorityText[task.priority] : "inherit",
                outline: selected ? "1px solid var(--b3-theme-primary)" : undefined,
                opacity: dragging ? 0.4 : 1,
            }}
        >
            {/* Task=document, no native checkbox — this checkbox writes custom-quipulo-done */}
            <input
                type="checkbox"
                data-quipulo-check={task.id}
                checked={task.done !== null}
                disabled={local}
                title={task.done ? t("task.completedTitle") : t("task.markDone")}
                aria-label={task.done ? t("task.uncheckAria", { title: task.title || t("task.untitled") }) : t("task.checkAria", { title: task.title || t("task.untitled") })}
                onClick={e => e.stopPropagation()}
                onChange={() => onToggleDone()}
                style={{ flex: "0 0 auto", margin: 0, cursor: "pointer" }}
            />
            <span style={{
                flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                textDecoration: task.done ? "line-through" : undefined,
                opacity: task.done ? 0.6 : undefined,
            }}>
                {task.title || t("list.unnamed")}
            </span>
            {meta && (
                <span style={{ flex: "0 0 auto", color: muted.color, fontSize: font.micro }}>
                    {task.repeat && <span title={t("task.repeatTitle")}>↻</span>}
                    {task.hasReminder && <span title={t("task.reminder")}>🔔</span>}
                    {task.tags.map(tag => (
                        <span key={tag} data-quipulo-tag={tag} style={{ marginLeft: space.hair }}>#{tag}</span>
                    ))}
                </span>
            )}
            {showTime && time && <span style={{ flex: "0 0 auto", color: muted.color, fontSize: font.micro }}>{time}</span>}
        </div>
    );
}
