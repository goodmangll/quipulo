/**
 * Calendar left sidebar: mini month calendar + my lists + subscribed calendars.
 *
 * This is the calendar's own **filter bar**, not global navigation — main view navigation still lives in SiYuan's left dock.
 * Expanded state is stored in `CalPrefs.sidebarOpen`; it can be collapsed on narrow screens.
 */
import type { CalendarSub, CalPrefs } from "./host";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import { placeMenu } from "../panel/popover";
import { color, font, leading, muted, priorityColor, radius, space, surface } from "../theme/tokens";
import { monthGrid, monthLabel, weekdayHeaders } from "./calendar";
import { CALENDAR_SUBSCRIPTIONS_ENABLED } from "./featureFlags";
import { ListRenameDialog } from "./ListRenameDialog";

const LIST_DOT_TOKENS = [
    color.chartDone, priorityColor.medium, priorityColor.low, priorityColor.high, color.primaryStrong,
];

/** List name → stable color (the same list keeps the same color every time, regardless of task order) */
export function listDotColor(name: string): string {
    if (!name) {
        return color.primaryStrong;
    }
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    return LIST_DOT_TOKENS[hash % LIST_DOT_TOKENS.length];
}

export interface CalendarSidebarProps {
    anchor: string;
    today: string;
    prefs: CalPrefs;
    /** My lists (excluding Inbox) */
    lists: string[];
    subs: CalendarSub[];
    /** Dates with tasks or subscribed events, dotted in the mini month calendar */
    markedDays: ReadonlySet<string>;
    onPickDay: (day: string) => void;
    onShiftMonth: (delta: number) => void;
    onToggleList: (name: string) => void;
    onToggleCalendar: (id: string) => void;
    onManageSubs: () => void;
    /** Rename a whole list across all tasks; absent when the host cannot rename lists */
    onRenameList?: (from: string, to: string) => void;
    /** Disable rename while a previous rename is still being indexed */
    renameListDisabled?: boolean;
}

function ListRowMenu({ name, anchor, onClose, onRename }: {
    name: string;
    anchor: HTMLElement;
    onClose: (returnFocus: boolean) => void;
    onRename: () => void;
}) {
    const { t } = useI18n();
    const menuRef = useRef<HTMLDivElement>(null);
    const itemRef = useRef<HTMLButtonElement>(null);
    const [place, setPlace] = useState({ left: -9999, top: -9999, width: 160 });

    useLayoutEffect(() => {
        const el = menuRef.current;
        if (!el) {
            return;
        }
        const rect = anchor.getBoundingClientRect();
        const trigger = rect.width > 0 || rect.height > 0
            ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height }
            : { x: space.lg, y: space.lg + space.xxl, w: 0, h: 0 };
        const placement = placeMenu({
            trigger,
            menu: { w: el.offsetWidth || 160, h: el.offsetHeight || 36 },
            viewport: { w: window.innerWidth || 1200, h: window.innerHeight || 800 },
            gap: space.xs,
            margin: space.sm,
        });
        setPlace({ left: placement.left, top: placement.top, width: Math.max(placement.width, 140) });
    }, [anchor]);

    useEffect(() => {
        itemRef.current?.focus();
        const onDown = (e: MouseEvent): void => {
            if (!menuRef.current?.contains(e.target as Node)) {
                onClose(false);
            }
        };
        const close = (): void => onClose(false);
        document.addEventListener("mousedown", onDown);
        window.addEventListener("scroll", close, true);
        window.addEventListener("resize", close);
        return () => {
            document.removeEventListener("mousedown", onDown);
            window.removeEventListener("scroll", close, true);
            window.removeEventListener("resize", close);
        };
    }, [onClose]);

    return createPortal(
        <div
            ref={menuRef}
            className="quipulo-row-menu quipulo-pop-in"
            role="menu"
            aria-label={t("calendar.listMenuAria", { name })}
            data-quipulo-list-menu={name}
            onKeyDown={(e) => {
                if (e.key === "Escape") {
                    e.preventDefault();
                    onClose(true);
                } else if (e.key === "Tab") {
                    onClose(false);
                }
            }}
            onClick={(e) => { e.stopPropagation(); }}
            style={{
                position: "fixed", left: place.left, top: place.top, width: place.width,
                zIndex: 30, padding: space.xs, borderRadius: radius.xl,
                border: `1px solid ${surface.cardBorder}`, background: surface.card,
                boxShadow: surface.popoverShadow, fontSize: font.small,
            }}
        >
            <button
                ref={itemRef}
                type="button"
                role="menuitem"
                data-quipulo-list-menu-item="rename"
                onClick={() => {
                    onClose(false);
                    onRename();
                }}
                style={{
                    display: "flex", alignItems: "center", width: "100%", textAlign: "left",
                    padding: `${space.xs}px ${space.md}px`, border: "none", background: "transparent",
                    cursor: "pointer", borderRadius: radius.md, color: "inherit", fontFamily: "inherit",
                    fontSize: font.small,
                }}
            >
                {t("calendar.renameList")}
            </button>
        </div>,
        document.body,
    );
}

export function CalendarSidebar(p: CalendarSidebarProps) {
    const i18n = useI18n();
    const { t } = i18n;
    const weeks = useMemo(() => monthGrid(p.anchor, p.prefs.weekStart), [p.anchor, p.prefs.weekStart]);
    const headers = weekdayHeaders(p.prefs.weekStart, i18n.locale);
    const [menu, setMenu] = useState<{ name: string; anchor: HTMLElement } | null>(null);
    const [renameTarget, setRenameTarget] = useState<string | null>(null);

    const closeMenu = useCallback((returnFocus: boolean): void => {
        if (returnFocus && menu?.anchor.isConnected) {
            menu.anchor.focus({ preventScroll: true });
        }
        setMenu(null);
    }, [menu]);

    const checkRow = (
        key: string,
        label: string,
        dotColor: string,
        checked: boolean,
        onChange: () => void,
        dataAttr: string,
        kind: "list" | "sub",
    ) => (
        <label
            key={key}
            data-quipulo-cal-list-toggle={kind === "list" ? dataAttr : undefined}
            data-quipulo-cal-toggle={kind === "sub" ? dataAttr : undefined}
            title={label}
            style={{
                display: "flex", alignItems: "center", gap: space.sm,
                padding: `${space.hair}px ${space.xs}px`, borderRadius: radius.sm,
                cursor: "pointer", fontSize: font.small,
            }}
        >
            <input
                type="checkbox"
                checked={checked}
                onChange={onChange}
                style={{ flex: "0 0 auto", margin: 0, cursor: "pointer" }}
            />
            <span style={{
                width: 8, height: 8, borderRadius: "50%", flex: "0 0 auto", background: dotColor,
            }} />
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {label}
            </span>
        </label>
    );

    const listRow = (
        key: string,
        label: string,
        dotColor: string,
        checked: boolean,
        onChange: () => void,
        name?: string,
    ) => {
        const canRename = name !== undefined && !!p.onRenameList;
        const openMenu = (anchor: HTMLElement): void => {
            if (p.renameListDisabled) {
                return;
            }
            setMenu({ name: name ?? "", anchor });
        };
        return (
            <div
                key={key}
                data-quipulo-cal-list-row={name}
                style={{ display: "flex", alignItems: "center", gap: space.hair }}
            >
                <label
                    data-quipulo-cal-list-toggle={name ?? "inbox"}
                    title={label}
                    onContextMenu={canRename
                        ? (e) => {
                                if (p.renameListDisabled) {
                                    return;
                                }
                                e.preventDefault();
                                const button = e.currentTarget.parentElement
                                    ?.querySelector<HTMLElement>("[data-quipulo-cal-list-menu]");
                                openMenu(button ?? e.currentTarget);
                            }
                        : undefined}
                    style={{
                        display: "flex", alignItems: "center", gap: space.sm, flex: 1, minWidth: 0,
                        padding: `${space.hair}px ${space.xs}px`, borderRadius: radius.sm,
                        cursor: "pointer", fontSize: font.small,
                    }}
                >
                    <input
                        type="checkbox"
                        checked={checked}
                        onChange={onChange}
                        style={{ flex: "0 0 auto", margin: 0, cursor: "pointer" }}
                    />
                    <span style={{
                        width: 8, height: 8, borderRadius: "50%", flex: "0 0 auto", background: dotColor,
                    }} />
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {label}
                    </span>
                </label>
                {canRename && (
                    <button
                        type="button"
                        data-quipulo-cal-list-menu={name}
                        aria-label={t("calendar.listMenuAria", { name: name ?? "" })}
                        title={t("calendar.renameList")}
                        aria-haspopup="menu"
                        aria-expanded={menu?.name === name}
                        disabled={p.renameListDisabled}
                        onClick={(e) => {
                            e.stopPropagation();
                            openMenu(e.currentTarget);
                        }}
                        style={{
                            border: "none", background: "transparent", color: muted.color,
                            cursor: p.renameListDisabled ? "default" : "pointer",
                            opacity: p.renameListDisabled ? 0.4 : 1,
                            padding: 0, width: 22, height: 22, borderRadius: radius.sm,
                            flex: "0 0 auto", fontFamily: "inherit", fontSize: font.small,
                        }}
                    >
                        ⋯
                    </button>
                )}
            </div>
        );
    };

    return (
        <>
            <aside
                data-quipulo-cal-sidebar="1"
                aria-label={t("calendar.sidebarAria")}
                style={{
                    width: 196, flex: "0 0 196px", boxSizing: "border-box",
                    borderRight: `1px solid ${surface.cardBorder}`,
                    background: surface.column,
                    padding: space.md, overflowY: "auto",
                    display: "flex", flexDirection: "column", gap: space.lg,
                }}
            >
                {/* Mini month calendar */}
                <div data-quipulo-mini-month="1">
                    <div style={{ display: "flex", alignItems: "center", gap: space.hair, marginBottom: space.xs }}>
                        <strong style={{ flex: 1, fontSize: font.small, fontWeight: 600 }}>
                            {monthLabel(p.anchor, i18n.locale)}
                        </strong>
                        <button
                            type="button"
                            data-quipulo-mini-prev="1"
                            aria-label={t("calendar.prevMonth")}
                            onClick={() => p.onShiftMonth(-1)}
                            style={{
                                border: "none", background: "transparent", cursor: "pointer",
                                fontSize: font.small, padding: space.hair, color: muted.color,
                            }}
                        >
                            ‹
                        </button>
                        <button
                            type="button"
                            data-quipulo-mini-next="1"
                            aria-label={t("calendar.nextMonth")}
                            onClick={() => p.onShiftMonth(1)}
                            style={{
                                border: "none", background: "transparent", cursor: "pointer",
                                fontSize: font.small, padding: space.hair, color: muted.color,
                            }}
                        >
                            ›
                        </button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: space.hair }}>
                        {headers.map(h => (
                            <div
                                key={h}
                                aria-hidden="true"
                                style={{ textAlign: "center", fontSize: font.micro, color: muted.color, paddingBottom: space.hair }}
                            >
                                {h}
                            </div>
                        ))}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: space.hair }}>
                        {weeks.flat().map((c) => {
                            const isToday = c.day === p.today;
                            const selected = c.day === p.anchor;
                            const marked = p.markedDays.has(c.day);
                            return (
                                <button
                                    key={c.day}
                                    type="button"
                                    data-quipulo-mini-day={c.day}
                                    aria-label={c.day}
                                    aria-pressed={selected}
                                    onClick={() => p.onPickDay(c.day)}
                                    style={{
                                        height: 26, border: "none", cursor: "pointer", padding: 0,
                                        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                                        gap: 0, borderRadius: radius.sm,
                                        fontSize: font.micro, lineHeight: leading.none,
                                        color: isToday ? color.onPrimary : c.inMonth ? "inherit" : undefined,
                                        opacity: isToday || c.inMonth ? 1 : muted.normal,
                                        background: isToday ? color.primaryStrong : selected ? surface.card : "transparent",
                                        boxShadow: selected && !isToday ? surface.cardShadow : undefined,
                                        fontWeight: selected || isToday ? 600 : 400,
                                    }}
                                >
                                    <span>{Number(c.day.slice(6, 8))}</span>
                                    <span style={{
                                        width: 3, height: 3, borderRadius: "50%",
                                        background: isToday ? color.onPrimary : color.primaryStrong,
                                        opacity: marked ? 1 : 0,
                                    }} />
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* My lists */}
                <div data-quipulo-cal-lists="1">
                    <div style={{ fontSize: font.micro, color: muted.color, marginBottom: space.xs, fontWeight: 600 }}>
                        {t("calendar.myLists")}
                    </div>
                    {listRow("inbox", t("list.inbox"), listDotColor(""), !p.prefs.hiddenLists.includes(""),
                        () => p.onToggleList(""))}
                    {p.lists.map(name => listRow(
                        name,
                        name,
                        listDotColor(name),
                        !p.prefs.hiddenLists.includes(name),
                        () => p.onToggleList(name),
                        name,
                    ))}
                </div>

                {/* Subscribed calendars — temporarily hidden (see featureFlags.ts) */}
                {CALENDAR_SUBSCRIPTIONS_ENABLED && (
                    <div data-quipulo-cal-subs="1">
                        <div style={{ display: "flex", alignItems: "center", gap: space.xs, marginBottom: space.xs }}>
                            <span style={{ flex: 1, fontSize: font.micro, color: muted.color, fontWeight: 600 }}>
                                {t("calendar.subscriptions")}
                            </span>
                            <button
                                type="button"
                                data-quipulo-cal-manage="1"
                                onClick={p.onManageSubs}
                                style={{
                                    border: "none", background: "transparent", color: color.primaryText,
                                    cursor: "pointer", fontSize: font.micro, padding: 0,
                                }}
                            >
                                {t("calendar.manage")}
                            </button>
                        </div>
                        {p.subs.length === 0 && (
                            <div style={{ fontSize: font.micro, color: muted.color }}>{t("calendar.noSubscriptions")}</div>
                        )}
                        {p.subs.map(s => checkRow(
                            s.id,
                            s.name,
                            s.color,
                            !p.prefs.hiddenCalendars.includes(s.id),
                            () => p.onToggleCalendar(s.id),
                            s.id,
                            "sub",
                        ))}
                    </div>
                )}
            </aside>
            {menu && (
                <ListRowMenu
                    name={menu.name}
                    anchor={menu.anchor}
                    onClose={closeMenu}
                    onRename={() => { setRenameTarget(menu.name); }}
                />
            )}
            {renameTarget !== null && (
                <ListRenameDialog
                    name={renameTarget}
                    existingLists={p.lists}
                    onCancel={() => { setRenameTarget(null); }}
                    onSubmit={(nextName) => {
                        const from = renameTarget;
                        setRenameTarget(null);
                        p.onRenameList?.(from, nextName);
                    }}
                />
            )}
        </>
    );
}
