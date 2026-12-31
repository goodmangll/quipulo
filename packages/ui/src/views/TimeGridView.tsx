/**
 * Week / day views: a 7-column or 1-column time grid.
 *
 * Layout (top to bottom): day headers → all-day/multi-day event bars + all-day task area → scrollable time grid (00:00–23:59).
 * Timed events/tasks are positioned by minute; overlaps split into side-by-side lanes; clicking/dragging/double-clicking empty space creates a task.
 */

import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from "react";
import type { TimeBlock } from "./eventLayout";
import type { HolidayMap } from "./holiday";
import type { CalPrefs, ExternalEvent } from "./host";
import type { ViewTask } from "./model";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/context";
import { color, font, leading, muted, radius, space, surface } from "../theme/tokens";
import { calendarCulture } from "./calendarCulture";
import { eventDisplayName } from "./calendarText";
import { eventDayRange, layoutLanes, layoutRangeBars } from "./eventLayout";
import { isWeekend } from "./holiday";
import { lunarOf } from "./lunar";
import { minutesOfStamp } from "./model";
import { TaskChip, timeOf } from "./TaskChip";
import { allDayTasksOf, hourLabel, minutesOf, taskRangeOnDay, timedTasksOf, weekdayShort } from "./timegrid";

/** Pixel height per hour */
const HOUR_H = 44;
const HOURS = 24;
/** Snap to 15 minutes when dragging on the time grid */
const SNAP = 15;
/** On open, jump straight to working hours so users don't scroll past 00:00–08:00 */
const INITIAL_SCROLL_HOUR = 8;

/** "Selected time range" preview block shown while the quick-create overlay is open */
export interface DraftPreview {
    day: string;
    /** Minutes into the day */
    start: number;
    end: number;
    title: string;
    allDay?: boolean;
}

export interface TimeGridViewProps {
    days: string[];
    today: string;
    now: string;
    prefs: CalPrefs;
    tasks: ViewTask[];
    events: ExternalEvent[];
    holidays: HolidayMap;
    /** Draft preview in quick create (selected time range block) */
    draftPreview: DraftPreview | null;
    selected: (id: string) => boolean;
    dragging: (id: string) => boolean;
    onOpen: (t: ViewTask, e: ReactMouseEvent<HTMLElement>) => void;
    onEventOpen: (ev: ExternalEvent, e: ReactMouseEvent<HTMLElement>) => void;
    onToggleDone: (t: ViewTask) => void;
    onSelectToggle: (t: ViewTask) => void;
    onDragStart: (e: ReactDragEvent, t: ViewTask) => void;
    onDragEnd: () => void;
    /** Drop onto the all-day area: changes date only */
    onDropAllDay: (day: string, transfer?: string) => void;
    /** Drop onto the time grid: changes date + time (minutes = minutes into the day) */
    onDropAt: (day: string, minutes: number, transfer?: string) => void;
    /** Resize a timed task by dragging its bottom edge (minutes into the day) */
    onResizeTask: (t: ViewTask, day: string, startMinutes: number, endMinutes: number) => void;
    /** Click/drag-select/double-click a time slot to create (minutes = snapped start minute; drag-select also passes endMinutes) */
    onCreateAt: (day: string, minutes: number, at: { x: number; y: number }, endMinutes?: number) => void;
}

interface SelectRange {
    day: string;
    start: number;
    end: number;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    return !!el?.closest?.("button,input,select,textarea,[data-quipulo-card],[data-quipulo-event]");
}

const clockText = (minutes: number): string =>
    `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Event start/end minutes on a day (multi-day events clipped to that day's segment) */
function eventMinutesOnDay(ev: ExternalEvent, day: string): { start: number; end: number } | null {
    const range = eventDayRange(ev);
    if (day < range.startDay || day > range.endDay) {
        return null;
    }
    const start = day === range.startDay ? (minutesOf(ev.start) ?? 0) : 0;
    let end = 24 * 60;
    if (day === range.endDay) {
        const endDay = ev.end.slice(0, 8);
        if (endDay === day && ev.end.length >= 12) {
            end = minutesOf(ev.end) ?? 24 * 60;
        }
    }
    if (end <= start) {
        end = Math.min(24 * 60, start + 15);
    }
    return { start, end };
}

export function TimeGridView(p: TimeGridViewProps) {
    const i18n = useI18n();
    const { t } = i18n;
    const culture = calendarCulture(p.prefs, i18n.locale);
    const single = p.days.length === 1;
    const scrollRef = useRef<HTMLDivElement>(null);
    const selectingRef = useRef<{ day: string; start: number; moved: boolean } | null>(null);
    const suppressClickRef = useRef(false);
    const [selection, setSelection] = useState<SelectRange | null>(null);
    const [dragPreview, setDragPreview] = useState<{ day: string; minutes: number } | null>(null);
    const [dragAllDay, setDragAllDay] = useState<string | null>(null);
    const [resizePreview, setResizePreview] = useState<{ taskId: string; day: string; start: number; end: number } | null>(null);
    /** Width taken by the time-grid scrollbar: headers and all-day area add the same right padding so columns align */
    const [scrollbarWidth, setScrollbarWidth] = useState(0);
    const firstDay = p.days[0];
    const dayCount = p.days.length;

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) {
            return;
        }
        el.scrollTop = INITIAL_SCROLL_HOUR * HOUR_H;
        const syncScrollbar = (): void => {
            const next = Math.max(0, el.offsetWidth - el.clientWidth);
            setScrollbarWidth(prev => (prev === next ? prev : next));
        };
        const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncScrollbar);
        ro?.observe(el);
        window.addEventListener("resize", syncScrollbar);
        const raf = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame(syncScrollbar)
            : null;
        return () => {
            ro?.disconnect();
            window.removeEventListener("resize", syncScrollbar);
            if (raf !== null && typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(raf);
            }
        };
    }, [firstDay, dayCount]);

    /** Mouse/pointer y within the time grid → snapped minutes into the day */
    const minutesAt = (el: HTMLElement, clientY: number): number => {
        const rect = el.getBoundingClientRect();
        const raw = ((clientY - rect.top) / HOUR_H) * 60;
        return Math.max(0, Math.min(23 * 60 + 45, Math.round(raw / SNAP) * SNAP));
    };
    const minutesFromEvent = (e: ReactMouseEvent<HTMLElement>): number => minutesAt(e.currentTarget, e.clientY);

    const draggedTask = p.tasks.find(t => p.dragging(t.id)) ?? null;
    const dragDuration = (() => {
        if (!draggedTask) {
            return 30;
        }
        const s = draggedTask.start ? minutesOfStamp(draggedTask.start) : null;
        const d = minutesOf(draggedTask.due);
        return s !== null && d !== null && d > s ? Math.max(SNAP, d - s) : 30;
    })();

    const nowDay = p.now.slice(0, 8);
    const nowMinutes = minutesOf(p.now);
    const allDayBars = layoutRangeBars(p.days, p.events, { allDayOnly: true });

    const openDraftAt = (e: ReactMouseEvent<HTMLElement>, day: string, endMinutes?: number): void => {
        p.onCreateAt(day, minutesFromEvent(e), { x: e.clientX, y: e.clientY }, endMinutes);
    };

    /** Drag the bottom edge of a timed task: live preview, one optimistic commit on release. */
    const startResize = (
        e: ReactMouseEvent<HTMLElement>,
        t: ViewTask,
        day: string,
        start: number,
        end: number,
    ): void => {
        e.preventDefault();
        e.stopPropagation();
        const startY = e.clientY;
        let latestEnd = end;
        setResizePreview({ taskId: t.id, day, start, end });
        const onMove = (ev: MouseEvent): void => {
            const delta = Math.round((((ev.clientY - startY) / HOUR_H) * 60) / SNAP) * SNAP;
            const next = Math.max(start + SNAP, Math.min(23 * 60 + 45, end + delta));
            latestEnd = next;
            setResizePreview({ taskId: t.id, day, start, end: next });
        };
        const onUp = (): void => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            setResizePreview(null);
            if (latestEnd !== end) {
                p.onResizeTask(t, day, start, latestEnd);
            }
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
    };

    return (
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            {/* Day headers (right padding matches scrollbar width so columns align with the time grid) */}
            <div
                data-quipulo-day-header="1"
                style={{
                    display: "grid", gridTemplateColumns: `48px repeat(${p.days.length}, minmax(0, 1fr))`,
                    paddingRight: scrollbarWidth, boxSizing: "border-box",
                    borderBottom: `1px solid ${surface.cardBorder}`, background: surface.card,
                }}
            >
                <div />
                {p.days.map((day) => {
                    const hol = culture.showHoliday ? p.holidays[day] : undefined;
                    const lunar = culture.showLunar ? lunarOf(day) : null;
                    const red = isWeekend(day) || hol?.kind === "off";
                    const isToday = day === p.today;
                    return (
                        <div key={day} style={{ textAlign: "center", padding: `${space.xs}px ${space.hair}px ${space.sm}px`, borderLeft: `1px solid ${surface.cardBorder}` }}>
                            <div style={{
                                fontSize: font.micro, fontWeight: 500,
                                color: red ? color.holidayOff : undefined,
                                opacity: red || isToday ? 1 : muted.normal,
                            }}>
                                {weekdayShort(day, i18n.locale)}
                            </div>
                            <div style={{ display: "flex", justifyContent: "center", marginTop: space.hair }}>
                                {isToday ? (
                                    <span style={{
                                        display: "inline-flex", alignItems: "center", justifyContent: "center",
                                        width: 28, height: 28, borderRadius: "50%",
                                        background: color.primaryStrong, color: color.onPrimary,
                                        fontSize: font.title, fontWeight: 600,
                                    }}>
                                        {Number(day.slice(6, 8))}
                                    </span>
                                ) : (
                                    <span style={{ fontSize: font.title, fontWeight: 500, lineHeight: "28px" }}>
                                        {Number(day.slice(6, 8))}
                                    </span>
                                )}
                            </div>
                            {!single ? (
                                <div style={{
                                    fontSize: font.micro, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                    color: hol?.kind === "off" ? color.holidayOff : hol?.kind === "work" ? color.holidayWork : red ? color.holidayOff : undefined,
                                    opacity: hol || red ? 1 : muted.normal,
                                }}>
                                    {hol ? (hol.kind === "work" ? t("calendar.workdayBadge", { name: hol.name }) : hol.name) : (lunar?.label ?? "")}
                                </div>
                            ) : (
                                <div style={{ fontSize: font.micro, color: muted.color }}>
                                    {hol ? (hol.kind === "work" ? t("calendar.workdayBadge", { name: hol.name }) : hol.name) : (lunar?.label ?? "")}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* All-day area: multi-day event bars on top, all-day tasks per column below (same scrollbar padding) */}
            <div
                data-quipulo-allday-row="1"
                style={{
                    display: "grid", gridTemplateColumns: "48px minmax(0, 1fr)",
                    paddingRight: scrollbarWidth, boxSizing: "border-box",
                    borderBottom: `1px solid ${surface.cardBorder}`,
                }}
            >
                <div style={{ fontSize: font.micro, color: muted.color, textAlign: "right", padding: `${space.xs}px ${space.xs}px` }}>{t("calendar.allDay")}</div>
                <div style={{ minWidth: 0 }}>
                    {allDayBars.length > 0 && (
                        <div
                            data-quipulo-allday-bars="1"
                            style={{
                                display: "grid", gridTemplateColumns: `repeat(${p.days.length}, minmax(0, 1fr))`,
                                gridAutoRows: "minmax(18px, auto)", gap: space.hair,
                                padding: `${space.hair}px ${space.hair}px 0`,
                            }}
                        >
                            {allDayBars.map(b => (
                                <button
                                    key={`${b.event.id}-${b.startCol}`}
                                    type="button"
                                    data-quipulo-event={b.event.id}
                                    data-quipulo-allday-bar="1"
                                    title={eventDisplayName(b.event, i18n)}
                                    onClick={(e) => { e.stopPropagation(); p.onEventOpen(b.event, e); }}
                                    onDoubleClick={e => e.stopPropagation()}
                                    style={{
                                        gridColumn: `${b.startCol + 1} / span ${b.span}`,
                                        gridRow: b.lane + 1,
                                        display: "block", width: "100%", minWidth: 0, boxSizing: "border-box",
                                        textAlign: "left", fontSize: font.micro, padding: `0 ${space.hair}px`,
                                        color: "inherit", cursor: "pointer", whiteSpace: "nowrap",
                                        overflow: "hidden", textOverflow: "ellipsis",
                                        border: "none", borderLeft: `2px solid ${b.event.color}`,
                                        background: `${b.event.color}22`, borderRadius: radius.sm,
                                    }}
                                >
                                    {b.continuesBefore ? "‹ " : ""}{eventDisplayName(b.event, i18n)}{b.continuesAfter ? " ›" : ""}
                                </button>
                            ))}
                        </div>
                    )}
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${p.days.length}, minmax(0, 1fr))`, maxHeight: 96, overflowY: "auto" }}>
                        {p.days.map((day) => {
                            const allDay = allDayTasksOf(p.tasks, day);
                            return (
                                <div
                                    key={day}
                                    data-quipulo-allday={day}
                                    onDragOver={(e) => { e.preventDefault(); setDragAllDay(day); }}
                                    onDragLeave={(e) => {
                                        const related = e.relatedTarget;
                                        if (related instanceof Node && e.currentTarget.contains(related)) {
                                            return;
                                        }
                                        setDragAllDay(prev => (prev === day ? null : prev));
                                    }}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        setDragAllDay(null);
                                        p.onDropAllDay(day, e.dataTransfer?.getData("text/plain") || undefined);
                                    }}
                                    style={{
                                        borderLeft: `1px solid ${surface.cardBorder}`, padding: space.xs, minHeight: 24,
                                        background: dragAllDay === day ? "color-mix(in srgb, var(--b3-theme-primary) 8%, transparent)" : undefined,
                                    }}
                                >
                                    {p.draftPreview?.allDay && p.draftPreview.day === day && (
                                        <div
                                            data-quipulo-draft-block="1"
                                            data-quipulo-draft-allday="1"
                                            style={{
                                                fontSize: font.micro, padding: `${space.hair}px ${space.sm}px`,
                                                marginBottom: space.hair, borderRadius: radius.sm,
                                                background: color.primaryStrong, color: color.onPrimary,
                                                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                                pointerEvents: "none",
                                            }}
                                        >
                                            <span style={{ fontWeight: 600 }}>{p.draftPreview.title || t("calendar.untitled")}</span>
                                            <span style={{ marginLeft: space.xs }}>{t("calendar.allDay")}</span>
                                        </div>
                                    )}
                                    {allDay.map(t => (
                                        <TaskChip
                                            key={t.id} task={t} selected={p.selected(t.id)} dragging={p.dragging(t.id)}
                                            onOpen={e => p.onOpen(t, e)} onToggleDone={() => p.onToggleDone(t)}
                                            onSelectToggle={() => p.onSelectToggle(t)}
                                            onDragStart={e => p.onDragStart(e, t)} onDragEnd={p.onDragEnd}
                                        />
                                    ))}
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Time grid */}
            <div
                ref={scrollRef}
                tabIndex={0}
                role="region"
                aria-label={t("calendar.timeAxisRegion")}
                data-quipulo-time-scroll="1"
                style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "grid", gridTemplateColumns: `48px repeat(${p.days.length}, minmax(0, 1fr))`, boxSizing: "border-box" }}
            >
                <div>
                    {Array.from({ length: HOURS }, (_, h) => (
                        <div key={h} style={{ height: HOUR_H, fontSize: font.micro, color: muted.color, textAlign: "right", paddingRight: space.xs, boxSizing: "border-box" }}>
                            {hourLabel(h)}
                        </div>
                    ))}
                </div>
                {p.days.map((day) => {
                    const dayTasks = timedTasksOf(p.tasks, day);
                    const taskRanges = new Map(dayTasks.map(t => [t.id, taskRangeOnDay(t, day)]));
                    const dayEvents = p.events
                        .filter(ev => !ev.allDay)
                        .map(ev => ({ ev, m: eventMinutesOnDay(ev, day) }))
                        .filter((x): x is { ev: ExternalEvent; m: { start: number; end: number } } => x.m !== null);
                    const blocks: TimeBlock[] = [
                        ...dayTasks.map((t) => {
                            const r = taskRanges.get(t.id) ?? taskRangeOnDay(t, day);
                            return { id: `t:${t.id}`, start: r.start, end: r.end };
                        }),
                        ...dayEvents.map(x => ({ id: `e:${x.ev.id}`, start: x.m.start, end: x.m.end })),
                    ];
                    const lanes = layoutLanes(blocks);
                    const slot = (id: string): React.CSSProperties => {
                        const info = lanes.get(id) ?? { lane: 0, lanes: 1 };
                        return {
                            left: `${(info.lane / info.lanes) * 100}%`,
                            width: `${100 / info.lanes}%`,
                            paddingLeft: space.hair, paddingRight: space.hair, boxSizing: "border-box",
                        };
                    };
                    return (
                        <div
                            key={day}
                            data-quipulo-col={day}
                            onDragOver={(e) => {
                                e.preventDefault();
                                const minutes = minutesAt(e.currentTarget, e.clientY);
                                setDragPreview(prev => (prev?.day === day && prev.minutes === minutes ? prev : { day, minutes }));
                            }}
                            onDragLeave={(e) => {
                                const related = e.relatedTarget;
                                if (related instanceof Node && e.currentTarget.contains(related)) {
                                    return;
                                }
                                setDragPreview(prev => (prev?.day === day ? null : prev));
                            }}
                            onDrop={(e) => {
                                e.preventDefault();
                                setDragPreview(null);
                                p.onDropAt(day, minutesFromEvent(e), e.dataTransfer?.getData("text/plain") || undefined);
                            }}
                            onMouseDown={(e) => {
                                if (e.button !== 0 || isInteractiveTarget(e.target)) {
                                    return;
                                }
                                const start = minutesFromEvent(e);
                                selectingRef.current = { day, start, moved: false };
                                setSelection({ day, start, end: start });
                            }}
                            onMouseMove={(e) => {
                                const cur = selectingRef.current;
                                if (!cur || cur.day !== day) {
                                    return;
                                }
                                const end = minutesFromEvent(e);
                                if (end !== cur.start) {
                                    cur.moved = true;
                                }
                                setSelection({ day, start: cur.start, end });
                            }}
                            onMouseUp={(e) => {
                                const cur = selectingRef.current;
                                if (!cur || cur.day !== day) {
                                    return;
                                }
                                const end = minutesFromEvent(e);
                                const moved = cur.moved || end !== cur.start;
                                selectingRef.current = null;
                                setSelection(null);
                                if (moved) {
                                    suppressClickRef.current = true;
                                    setTimeout(() => { suppressClickRef.current = false; }, 0);
                                    const startSel = Math.min(cur.start, end);
                                    const endSel = Math.max(cur.start, end);
                                    p.onCreateAt(day, startSel, { x: e.clientX, y: e.clientY }, endSel);
                                }
                            }}
                            onMouseLeave={() => {
                                if (selectingRef.current?.day === day) {
                                    selectingRef.current = null;
                                    setSelection(null);
                                }
                            }}
                            onClick={(e) => {
                                if (suppressClickRef.current) {
                                    suppressClickRef.current = false;
                                    return;
                                }
                                if (isInteractiveTarget(e.target)) {
                                    return;
                                }
                                openDraftAt(e, day);
                            }}
                            onDoubleClick={(e) => {
                                if (isInteractiveTarget(e.target)) {
                                    return;
                                }
                                openDraftAt(e, day);
                            }}
                            style={{
                                position: "relative", borderLeft: `1px solid ${surface.cardBorder}`, height: HOURS * HOUR_H,
                                background: dragPreview?.day === day
                                    ? "color-mix(in srgb, var(--b3-theme-primary) 8%, transparent)"
                                    : day === p.today ? "color-mix(in srgb, var(--b3-theme-primary) 4%, transparent)" : undefined,
                                cursor: "crosshair",
                            }}
                        >
                            {Array.from({ length: HOURS }, (_, h) => (
                                <div key={h} style={{ height: HOUR_H, borderTop: h === 0 ? undefined : `1px solid ${surface.cardBorder}`, boxSizing: "border-box" }} />
                            ))}

                            {/* Current-time line: drawn only in today's column */}
                            {day === nowDay && nowMinutes !== null && (
                                <div
                                    data-quipulo-now="1"
                                    aria-hidden="true"
                                    style={{
                                        position: "absolute", left: 0, right: 0, top: (nowMinutes / 60) * HOUR_H,
                                        height: 1, background: color.danger, zIndex: 3, pointerEvents: "none",
                                    }}
                                >
                                    <span style={{
                                        position: "absolute", left: -1, top: -3, width: 7, height: 7,
                                        borderRadius: "50%", background: color.danger,
                                    }} />
                                </div>
                            )}

                            {/* Drag-over drop preview: snapped start + preserved duration */}
                            {dragPreview?.day === day && (
                                <div
                                    data-quipulo-drag-preview="1"
                                    aria-hidden="true"
                                    style={{
                                        position: "absolute", left: 2, right: 2, zIndex: 2, pointerEvents: "none",
                                        top: (dragPreview.minutes / 60) * HOUR_H,
                                        height: Math.max(18, (dragDuration / 60) * HOUR_H - 2),
                                        boxSizing: "border-box", padding: `${space.hair}px ${space.sm}px`,
                                        overflow: "hidden", borderRadius: radius.sm,
                                        border: "1px dashed var(--b3-theme-primary)",
                                        background: "color-mix(in srgb, var(--b3-theme-primary) 14%, transparent)",
                                        color: color.primaryText, fontSize: font.micro, lineHeight: leading.tight,
                                    }}
                                >
                                    {clockText(dragPreview.minutes)} – {clockText(Math.min(24 * 60, dragPreview.minutes + dragDuration))}
                                </div>
                            )}

                            {/* Selected time range block while quick-creating (like Google Calendar's blue placeholder) */}
                            {p.draftPreview && !p.draftPreview.allDay && p.draftPreview.day === day && (
                                <div
                                    data-quipulo-draft-block="1"
                                    style={{
                                        position: "absolute", left: 2, right: 2, zIndex: 2, pointerEvents: "none",
                                        top: (p.draftPreview.start / 60) * HOUR_H,
                                        height: Math.max(22, ((p.draftPreview.end - p.draftPreview.start) / 60) * HOUR_H - 2),
                                        boxSizing: "border-box", padding: `${space.xs}px ${space.sm}px`,
                                        overflow: "hidden", borderRadius: radius.md,
                                        background: color.primaryStrong, color: color.onPrimary,
                                        boxShadow: surface.cardShadow, fontSize: font.micro, lineHeight: leading.tight,
                                    }}
                                >
                                    <div style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                        {p.draftPreview.title || t("list.unnamed")}
                                    </div>
                                    <div>
                                        {clockText(p.draftPreview.start)} – {clockText(p.draftPreview.end)}
                                    </div>
                                </div>
                            )}

                            {/* Preview of the drag-selected time range */}
                            {selection?.day === day && selection.end !== selection.start && (
                                <div
                                    data-quipulo-time-selection="1"
                                    aria-hidden="true"
                                    style={{
                                        position: "absolute", left: 2, right: 2, zIndex: 2, pointerEvents: "none",
                                        top: (Math.min(selection.start, selection.end) / 60) * HOUR_H,
                                        height: (Math.abs(selection.end - selection.start) / 60) * HOUR_H,
                                        border: "1px solid var(--b3-theme-primary)",
                                        background: "color-mix(in srgb, var(--b3-theme-primary) 16%, transparent)",
                                        borderRadius: radius.sm,
                                    }}
                                />
                            )}

                            {[...dayEvents].sort((a, b) => a.m.start - b.m.start).map(({ ev, m }) => {
                                const h = Math.max(18, ((Math.max(m.end, m.start + 15) - m.start) / 60) * HOUR_H);
                                return (
                                    <div key={ev.id} style={{ position: "absolute", top: (m.start / 60) * HOUR_H, height: h, ...slot(`e:${ev.id}`), zIndex: 1 }}>
                                        <button
                                            type="button"
                                            data-quipulo-event={ev.id}
                                            title={ev.name}
                                            onClick={(e) => { e.stopPropagation(); p.onEventOpen(ev, e); }}
                                            onDoubleClick={e => e.stopPropagation()}
                                            style={{
                                                width: "100%", height: "100%", boxSizing: "border-box",
                                                textAlign: "left", cursor: "pointer",
                                                fontSize: font.micro, padding: `${space.hair}px ${space.hair}px`, borderRadius: radius.sm, overflow: "hidden",
                                                border: "none", borderLeft: `3px solid ${ev.color}`, background: `${ev.color}22`,
                                            }}
                                        >
                                            <span style={{ color: muted.color }}>{timeOf(ev.start)} </span>{ev.name}
                                        </button>
                                    </div>
                                );
                            })}

                            {dayTasks.map((t) => {
                                const r = taskRanges.get(t.id) ?? taskRangeOnDay(t, day);
                                const preview = resizePreview?.taskId === t.id && resizePreview.day === day ? resizePreview : null;
                                const displayEnd = preview ? preview.end : r.end;
                                const h = Math.max(22, ((displayEnd - r.start) / 60) * HOUR_H - 2);
                                return (
                                    <div
                                        key={t.id}
                                        style={{
                                            position: "absolute", top: (r.start / 60) * HOUR_H, height: h,
                                            ...slot(`t:${t.id}`), zIndex: preview ? 4 : 1,
                                        }}
                                    >
                                        <TaskChip
                                            task={t} selected={p.selected(t.id)} dragging={p.dragging(t.id)}
                                            showTime fill timeText={`${clockText(r.start)}–${clockText(displayEnd)}`}
                                            onOpen={e => p.onOpen(t, e)} onToggleDone={() => p.onToggleDone(t)}
                                            onSelectToggle={() => p.onSelectToggle(t)}
                                            onDragStart={e => p.onDragStart(e, t)} onDragEnd={p.onDragEnd}
                                        />
                                        {(!t.day || t.day === day) && (
                                            <div
                                                data-quipulo-resize-handle={t.id}
                                                title={i18n.t("calendar.resizeTask")}
                                                role="separator"
                                                aria-orientation="horizontal"
                                                draggable={false}
                                                onDragStart={e => e.preventDefault()}
                                                onClick={e => e.stopPropagation()}
                                                onDoubleClick={e => e.stopPropagation()}
                                                onMouseDown={e => startResize(e, t, day, r.start, displayEnd)}
                                                style={{
                                                    position: "absolute", left: 0, right: 0, bottom: 0, height: 6,
                                                    cursor: "ns-resize", zIndex: 2,
                                                }}
                                            />
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
