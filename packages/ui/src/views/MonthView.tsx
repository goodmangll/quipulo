/**
 * Month view: header + 6×7 grid.
 *
 * Each week lays out subscribed event bars on top (multi-day events span columns, overlaps split into lanes), with
 * day number / lunar or holiday / task chips in the cells below. Lunar/holiday data is computed by the parent (this component does no I/O).
 */

import type { MouseEvent as ReactMouseEvent } from "react";
import type { GridCell } from "./calendar";
import type { HolidayMap } from "./holiday";
import type { CalPrefs, ExternalEvent } from "./host";
import type { ViewTask } from "./model";
import { useI18n } from "../i18n/context";
import { color, font, leading, muted, radius, space, surface } from "../theme/tokens";
import { weekdayHeaders } from "./calendar";
import { calendarCulture } from "./calendarCulture";
import { eventDisplayName } from "./calendarText";
import { layoutRangeBars } from "./eventLayout";
import { isWeekend } from "./holiday";
import { lunarOf } from "./lunar";
import { TaskChip } from "./TaskChip";

const CELL_TASK_LIMIT = 3;

export interface MonthViewProps {
    grid: GridCell[][];
    byDay: Map<string, ViewTask[]>;
    events: ExternalEvent[];
    today: string;
    prefs: CalPrefs;
    holidays: HolidayMap;
    overDay: string | null;
    /** Target date selected in quick create */
    draftDay: string | null;
    selected: (id: string) => boolean;
    dragging: (id: string) => boolean;
    onOpen: (t: ViewTask, e: ReactMouseEvent<HTMLElement>) => void;
    onEventOpen: (ev: ExternalEvent, e: ReactMouseEvent<HTMLElement>) => void;
    onToggleDone: (t: ViewTask) => void;
    onSelectToggle: (t: ViewTask) => void;
    onDragStart: (e: React.DragEvent, t: ViewTask) => void;
    onDragEnd: () => void;
    onDragOverDay: (day: string | null) => void;
    onDropDay: (day: string, transfer?: string) => void;
    onCellClick: (day: string, detail: number) => void;
    onCellDoubleClick: (day: string, at: { x: number; y: number }) => void;
}

export function MonthView(p: MonthViewProps) {
    const i18n = useI18n();
    const { t } = i18n;
    const culture = calendarCulture(p.prefs, i18n.locale);
    const headers = weekdayHeaders(p.prefs.weekStart, i18n.locale);
    return (
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            {/* Weekday header */}
            <div
                data-quipulo-cal-weekdays="1"
                aria-hidden="true"
                style={{
                    display: "grid", gridTemplateColumns: "repeat(7, 1fr)",
                    borderBottom: `1px solid ${surface.cardBorder}`,
                    background: surface.card,
                }}
            >
                {headers.map((label, i) => (
                    <div
                        key={label}
                        style={{
                            fontSize: font.micro, padding: `${space.xs}px ${space.sm}px`,
                            color: i >= 5 ? color.holidayOff : undefined,
                            opacity: i >= 5 ? 1 : muted.normal,
                            fontWeight: 500,
                        }}
                    >
                        {i18n.locale === "zh_CN" ? t("calendar.weekdayHeader", { day: label }) : label}
                    </div>
                ))}
            </div>

            <div
                data-quipulo-cal-grid="1"
                style={{ display: "grid", gridTemplateRows: "repeat(6, minmax(0, 1fr))", flex: 1, minHeight: 0 }}
            >
                {p.grid.map((row) => {
                    const rowDays = row.map(c => c.day);
                    const bars = layoutRangeBars(rowDays, p.events);
                    return (
                        <div key={rowDays[0]} style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
                            {bars.length > 0 && (
                                <div
                                    data-quipulo-month-bars={rowDays[0]}
                                    style={{
                                        display: "grid", gridTemplateColumns: "repeat(7, 1fr)",
                                        gridAutoRows: "minmax(18px, auto)", gap: space.hair,
                                        padding: `${space.hair}px ${space.xs}px`,
                                        borderBottom: `1px solid ${surface.cardBorder}`,
                                        flex: "0 0 auto",
                                    }}
                                >
                                    {bars.map(b => (
                                        <button
                                            key={`${b.event.id}-${rowDays[0]}`}
                                            type="button"
                                            data-quipulo-event={b.event.id}
                                            title={eventDisplayName(b.event, i18n)}
                                            onClick={(e) => { e.stopPropagation(); p.onEventOpen(b.event, e); }}
                                            onDoubleClick={e => e.stopPropagation()}
                                            style={{
                                                gridColumn: `${b.startCol + 1} / span ${b.span}`,
                                                gridRow: b.lane + 1,
                                                display: "block", width: "100%", minWidth: 0, boxSizing: "border-box",
                                                textAlign: "left", fontSize: font.micro, lineHeight: leading.tight,
                                                padding: `0 ${space.hair}px`, color: "inherit", cursor: "pointer",
                                                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                                border: "none", borderLeft: `2px solid ${b.event.color}`,
                                                background: `${b.event.color}22`, borderRadius: radius.sm,
                                            }}
                                        >
                                            {!b.event.allDay && <span style={{ color: muted.color }}>{b.event.start.slice(8, 10)}:{b.event.start.slice(10, 12)} </span>}
                                            {b.continuesBefore ? "‹ " : ""}{eventDisplayName(b.event, i18n)}{b.continuesAfter ? " ›" : ""}
                                        </button>
                                    ))}
                                </div>
                            )}

                            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", flex: 1, minHeight: 0 }}>
                                {row.map((c) => {
                                    const list = p.byDay.get(c.day) ?? [];
                                    const isToday = c.day === p.today;
                                    const sun = isWeekend(c.day);
                                    const hol = culture.showHoliday ? (p.holidays[c.day] ?? null) : null;
                                    const lunar = culture.showLunar ? lunarOf(c.day) : null;
                                    const weekendLike = sun || (hol?.kind === "off");
                                    return (
                                        <div
                                            key={c.day}
                                            data-quipulo-day={c.day}
                                            data-quipulo-today={isToday ? "1" : undefined}
                                            data-quipulo-draft-day={p.draftDay === c.day ? "1" : undefined}
                                            onDragOver={(e) => { e.preventDefault(); p.onDragOverDay(c.day); }}
                                            onDragLeave={() => p.onDragOverDay(null)}
                                            onDrop={(e) => {
                                                e.preventDefault();
                                                p.onDropDay(c.day, e.dataTransfer?.getData("text/plain") || undefined);
                                            }}
                                            onClick={(e) => { if (e.detail <= 1) { p.onCellClick(c.day, e.detail); } }}
                                            onDoubleClick={(e) => { p.onCellDoubleClick(c.day, { x: e.clientX, y: e.clientY }); }}
                                            style={{
                                                borderRight: `1px solid ${surface.cardBorder}`,
                                                borderBottom: `1px solid ${surface.cardBorder}`,
                                                padding: space.xs, overflow: "hidden", minHeight: 0, cursor: "pointer",
                                                background: p.overDay === c.day
                                                    ? "var(--b3-list-hover)"
                                                    : p.draftDay === c.day ? surface.chipNeutralBg : undefined,
                                                outline: p.draftDay === c.day ? "2px solid var(--b3-theme-primary)" : undefined,
                                                outlineOffset: -2,
                                                opacity: c.inMonth ? 1 : muted.normal,
                                            }}
                                        >
                                            <div style={{ display: "flex", alignItems: "center", gap: space.xs, lineHeight: "18px", minHeight: 18 }}>
                                                <span style={{ fontSize: font.small, flex: "0 0 auto" }}>
                                                    {isToday ? (
                                                        <span style={{
                                                            display: "inline-flex", alignItems: "center", justifyContent: "center",
                                                            width: 20, height: 20, borderRadius: "50%",
                                                            background: color.primaryStrong, color: color.onPrimary, fontWeight: 600,
                                                        }}>
                                                            {Number(c.day.slice(6, 8))}
                                                        </span>
                                                    ) : (
                                                        <span style={{ color: weekendLike ? color.holidayOff : undefined, fontWeight: 500 }}>
                                                            {Number(c.day.slice(6, 8))}
                                                        </span>
                                                    )}
                                                </span>
                                                <span style={{
                                                    fontSize: font.micro, flex: 1, minWidth: 0, overflow: "hidden", whiteSpace: "nowrap",
                                                    textAlign: "right",
                                                    color: hol?.kind === "off" ? color.holidayOff : hol?.kind === "work" ? color.holidayWork : undefined,
                                                    opacity: hol || lunar ? 1 : muted.normal,
                                                }}>
                                                    {hol ? (hol.kind === "work" ? t("calendar.workdayBadge", { name: hol.name }) : hol.name) : (lunar?.label ?? "")}
                                                </span>
                                            </div>

                                            {list.slice(0, CELL_TASK_LIMIT).map(t => (
                                                <TaskChip
                                                    key={t.id}
                                                    task={t}
                                                    selected={p.selected(t.id)}
                                                    dragging={p.dragging(t.id)}
                                                    showTime
                                                    onOpen={e => p.onOpen(t, e)}
                                                    onToggleDone={() => p.onToggleDone(t)}
                                                    onSelectToggle={() => p.onSelectToggle(t)}
                                                    onDragStart={e => p.onDragStart(e, t)}
                                                    onDragEnd={p.onDragEnd}
                                                />
                                            ))}
                                            {list.length > CELL_TASK_LIMIT && (
                                                <div style={{ fontSize: font.micro, color: muted.color, paddingLeft: space.hair }}>
                                                    {t("calendar.moreTasks", { count: list.length - CELL_TASK_LIMIT })}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
