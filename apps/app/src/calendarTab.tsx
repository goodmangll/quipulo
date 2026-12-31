/**
 * Calendar tab — **touch month view** (round one).
 *
 * ## Why build new instead of reusing desktop Calendar
 *
 * The existing calendar (`views/Calendar.tsx`) is for **desktop (SiYuan plugin panel)**:
 * its interactions rely on keyboard arrows, wheel, Esc, double-click space. Those either don't exist on touch
 * or fight scrolling/gestures. So this reuses its **pure logic** (`views/calendar.ts`'s
 * month grid, month shift, labels) with a toolbar touch shell.
 *
 * ## Only these in round one (deliberately restrained)
 *
 * 6×7 month grid + today highlight + dots on days with tasks + tap day to see tasks + tap task for detail + toggle done
 * + "Back to today" + month paging.
 *
 * Not included (round two): view switcher (list/year/week/3-day/day), drag to reschedule, ICS subscriptions and lunar entry.
 * Drag rescheduling fights scrolling on phone, and that's most of the cost.
 *
 * ## Data source
 *
 * **Same path** as desktop calendar: `host.loadRange(from, to, showDone)` — no second fetch path,
 * so interpretations of "which tasks count for this range" don't drift apart.
 */

import type { TaskStore } from "@quipulo/ui/store/taskStore";
import type { ViewHost } from "@quipulo/ui/views/host";
import type { ViewTask } from "@quipulo/ui/views/model";
import { C, F, S } from "@quipulo/ui/mobile/theme";
import { gridRange, isInMonth, monthGrid, monthLabel, shiftMonth, weekdayHeaders } from "@quipulo/ui/views/calendar";
import { toDay } from "@quipulo/ui/views/model";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { EmptyState } from "./ui";

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: C.bg },
    head: { flexDirection: "row", alignItems: "center", paddingHorizontal: S.gutter, paddingVertical: 10, gap: 8 },
    month: { flex: 1, fontSize: F.title, fontWeight: "600", color: C.text },
    navBtn: { width: S.touch, height: 36, alignItems: "center", justifyContent: "center" },
    todayBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: S.radius, backgroundColor: C.bgSide },
    todayTxt: { fontSize: F.meta, color: C.brand, fontWeight: "600" },
    weekRow: { flexDirection: "row", paddingHorizontal: 6, paddingBottom: 4 },
    weekCell: { flex: 1, textAlign: "center", fontSize: F.hint, color: C.dim },
    grid: { paddingHorizontal: 6 },
    gridRow: { flexDirection: "row" },
    cell: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 6, borderRadius: S.radius },
    cellOn: { backgroundColor: C.brandSoft },
    cellToday: { borderWidth: 1, borderColor: C.brand },
    day: { fontSize: F.row, color: C.text },
    dayOut: { color: C.faint },
    dayOn: { color: C.brand, fontWeight: "700" },
    dots: { flexDirection: "row", gap: 3, height: 6, marginTop: 2 },
    dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: C.brand },
    dotOverdue: { backgroundColor: C.danger },
    sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginTop: 8 },
    dayRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: S.gutter },
    dayHead: { flex: 1, paddingVertical: 10, fontSize: F.meta, color: C.dim },
    addBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: S.radius, backgroundColor: C.brandSoft },
    addTxt: { fontSize: F.row, color: C.brand, fontWeight: "700" },
    row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: S.gutter, minHeight: S.rowH },
    box: { width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: C.faint, alignItems: "center", justifyContent: "center" },
    boxDone: { backgroundColor: C.dim, borderColor: C.dim },
    title: { flex: 1, fontSize: F.row, color: C.text },
    titleDone: { color: C.dim, textDecorationLine: "line-through" },
    overdueTag: { fontSize: F.hint, color: C.danger },
    center: { paddingVertical: 40, alignItems: "center" },
});

/** yyyyMMdd → localized month/day label (Chinese UI renders it with CJK month/day markers). **Don't hand-slice other formats**: this project's date strings have no dashes */
function dayLabel(day: string): string {
    return `${Number(day.slice(4, 6))}月${Number(day.slice(6, 8))}日`;
}

/** Max 3 dots per day: more than that is unreadable noise */
const MAX_DOTS = 3;
/** Dot keys: no map index (array index keys misidentify rows on add/remove) */
const DOT_KEYS = ["d1", "d2", "d3"] as const;

export function CalendarTab({ host, store, today, onOpen, onToggle, onAdd }: {
    host: ViewHost;
    /**
     * ★ Must take store, not just host.
     *
     * The calendar uses `host.loadRange` (one month only), and **writes take ~2.5s to become visible to SQL**,
     * so two things only store can provide:
     *   1. `applyPending(rows)` — overlay unsettled changes (otherwise a new task doesn't appear,
     *      toggling does nothing, rescheduling leaves the cell in place);
     *   2. `version()` — refetch the range once a write settles (otherwise the cell jumps back when the optimistic value is removed).
     * The desktop calendar (`views/Calendar.tsx`) already wired both; the mobile round one missed them.
     */
    store: TaskStore;
    today: string;
    onOpen: (t: ViewTask) => void;
    onToggle: (t: ViewTask) => void;
    /** ＋ New: pass **the currently selected day** out as the due date */
    onAdd: (day: string) => void;
}): React.ReactNode {
    const [anchor, setAnchor] = useState(today);
    const [selected, setSelected] = useState(today);
    /**
     * Store fetched data together with **which range it belongs to**.
     *
     * Not `setTasks(null)` like "clear then fetch": synchronous setState in an effect causes an extra render
     * (and repo lint blocks it). Instead use a key to decide "is this data for the current range" —
     * if not, treat as loading: same semantics, no extra render.
     */
    const [data, setData] = useState<{ key: string; tasks: ViewTask[] } | null>(null);

    const grid = useMemo(() => monthGrid(anchor), [anchor]);
    const range = useMemo(() => gridRange(grid), [grid]);
    const headers = useMemo(() => weekdayHeaders(), []);
    const rangeKey = `${range.from}~${range.to}`;

    /**
     * Refetch with store: once writes settle and the overlay is removed, cells must return to SQL truth.
     * Without this wire, when the optimistic value is removed the UI stays on the old snapshot (same bug reported on desktop).
     */
    const storeVersion = useSyncExternalStore(
        fn => store.subscribe(fn),
        () => store.version(),
    );

    useEffect(() => {
        let alive = true;
        // Same fetch path as desktop calendar (includes overdue: items due before range.from must show too)
        void host.loadRange(range.from, range.to, false)
            .then((rs) => { if (alive) { setData({ key: rangeKey, tasks: rs }); } })
            .catch(() => { if (alive) { setData({ key: rangeKey, tasks: [] }); } });
        return () => { alive = false; };
    }, [host, range.from, range.to, rangeKey, storeVersion]);

    /** Data isn't for the current range → treat as loading (no sync setState in effect; lint blocks that) */
    const loading = data?.key !== rangeKey;
    const fetched = useMemo(() => (loading ? [] : data.tasks), [loading, data]);

    /**
     * ★ Overlay unsettled local changes.
     *
     * New tasks go through `store.add`, toggle/reschedule through `store.mutate` — all **optimistic**,
     * and SQL only sees them after index commit. Without this overlay users see
     * "created but not in calendar" / "tapped but nothing", while the DB is actually correct.
     *
     * Not `useMemo`: when pending changes, this component wakes via `version`, but the dependency list
     * lacks version, so memo returns the old result — optimistic changes never show.
     * `applyPending` returns its input unchanged (no copy) when no pending changes; computing each render is cheapest on this hot path.
     */
    const tasks = store.applyPending(fetched);

    /** Task count per day (for dots) */
    const byDay = useMemo(() => {
        const m = new Map<string, { total: number; overdue: number }>();
        for (const t of tasks) {
            // ★ Don't compare the full due string: due may be yyyyMMddHHmm (with time) — then it never matches,
            //   showing up as empty day task list and no dots under dates.
            const day = toDay(t.due);
            if (day === null) continue;
            const cur = m.get(day) ?? { total: 0, overdue: 0 };
            cur.total += 1;
            if (t.overdue) cur.overdue += 1;
            m.set(day, cur);
        }
        return m;
    }, [tasks]);

    const dayTasks = useMemo(
        () => tasks.filter(t => toDay(t.due) === selected),
        [tasks, selected],
    );

    const goToday = (): void => { setAnchor(today); setSelected(today); };

    return (
        <View style={styles.root} testID="calendar-tab">
            <View style={styles.head}>
                <Text style={styles.month} testID="cal-month">{monthLabel(anchor)}</Text>
                <Pressable testID="cal-today" onPress={goToday} style={styles.todayBtn} accessibilityRole="button" accessibilityLabel="回到今天">
                    <Text style={styles.todayTxt}>今天</Text>
                </Pressable>
                <Pressable testID="cal-prev" onPress={() => setAnchor(a => shiftMonth(a, -1))} style={styles.navBtn} accessibilityLabel="上个月">
                    <Text style={{ fontSize: F.lead, color: C.text }}>‹</Text>
                </Pressable>
                <Pressable testID="cal-next" onPress={() => setAnchor(a => shiftMonth(a, 1))} style={styles.navBtn} accessibilityLabel="下个月">
                    <Text style={{ fontSize: F.lead, color: C.text }}>›</Text>
                </Pressable>
            </View>

            <View style={styles.weekRow}>
                {headers.map(h => <Text key={h} style={styles.weekCell}>{h}</Text>)}
            </View>

            <View style={styles.grid}>
                {grid.map(row => (
                    <View key={row[0].day} style={styles.gridRow}>
                        {row.map((cell) => {
                            const on = cell.day === selected;
                            const isToday = cell.day === today;
                            const info = byDay.get(cell.day);
                            return (
                                <Pressable
                                    key={cell.day}
                                    testID={`cal-day-${cell.day}`}
                                    onPress={() => setSelected(cell.day)}
                                    style={[styles.cell, on ? styles.cellOn : null, isToday ? styles.cellToday : null]}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${cell.day}${info ? `，${info.total} 个任务` : ""}`}
                                >
                                    <Text style={[styles.day, !isInMonth(cell.day, anchor) ? styles.dayOut : null, on ? styles.dayOn : null]}>
                                        {Number(cell.day.slice(-2))}
                                    </Text>
                                    <View style={styles.dots}>
                                        {(info?.total ?? 0) > 0 ? (
                                            DOT_KEYS.slice(0, Math.min(info?.total ?? 0, MAX_DOTS)).map((k, idx) => (
                                                <View
                                                    key={`${cell.day}-${k}`}
                                                    style={[styles.dot, (info?.overdue ?? 0) > 0 && idx === 0 ? styles.dotOverdue : null]}
                                                />
                                            ))
                                        ) : null}
                                    </View>
                                </Pressable>
                            );
                        })}
                    </View>
                ))}
            </View>

            <View style={styles.sep} />
            <View style={styles.dayRow}>
                <Text style={styles.dayHead} testID="cal-day-head">{dayLabel(selected)}</Text>
                <Pressable testID="cal-add" onPress={() => onAdd(selected)} style={styles.addBtn} accessibilityRole="button" accessibilityLabel={`在${dayLabel(selected)}新建任务`}>
                    <Text style={styles.addTxt}>＋</Text>
                </Pressable>
            </View>

            {loading ? (
                <View style={styles.center}><ActivityIndicator testID="cal-loading" /></View>
            ) : dayTasks.length === 0 ? (
                <EmptyState title="你这一天没有任务" hint="放松一下吧" />
            ) : (
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 90 }}>
                    {dayTasks.map(t => (
                        <Pressable
                            key={t.id}
                            testID={`cal-task-${t.id}`}
                            onPress={() => onOpen(t)}
                            style={styles.row}
                            accessibilityRole="button"
                            accessibilityLabel={t.title || "无标题任务"}
                        >
                            <Pressable
                                testID={`cal-check-${t.id}`}
                                onPress={() => onToggle(t)}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked: !!t.done }}
                                accessibilityLabel={t.done ? "标记未完成" : "标记完成"}
                                style={[styles.box, t.done ? styles.boxDone : null]}
                            >
                                {t.done ? <Text style={{ color: C.onBrand, fontSize: F.hint }}>✓</Text> : null}
                            </Pressable>
                            <Text style={[styles.title, t.done ? styles.titleDone : null]} numberOfLines={2}>
                                {t.title || "无标题"}
                            </Text>
                            {t.overdue ? <Text style={styles.overdueTag}>逾期</Text> : null}
                        </Pressable>
                    ))}
                </ScrollView>
            )}
        </View>
    );
}
