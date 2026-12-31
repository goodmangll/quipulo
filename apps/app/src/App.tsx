import type { Conn } from "@quipulo/ui/app/session";
import type { TaskStore } from "@quipulo/ui/store/taskStore";
import type { ViewId } from "@quipulo/ui/views/host";
import type { ViewTask } from "@quipulo/ui/views/model";

import type { HomeEntry } from "./screens";
import type { TabId } from "./tabs";
import { buildAppViewHost } from "@quipulo/ui/app/appHost";
import { clearConn, installTransport, loadConn, saveConn } from "@quipulo/ui/app/session";
import { C, F, S } from "@quipulo/ui/mobile/theme";
import { createTaskStore } from "@quipulo/ui/store/taskStore";
import { fromNewTask } from "@quipulo/ui/views/model";
import { StatusBar } from "expo-status-bar";
/**
 * Quipulo · React Native shell
 *
 * ## Why React Native
 *
 * Android `TextView` / `Typeface.DEFAULT` follows the user's system font (Android switches it in
 * `bindApplication`), and React Native's `Text` is a real `TextView` — so RN `Text` follows the Android
 * system font. WebView (Chromium) only reads `/system/etc/fonts.xml`, ignores per-user settings, so it did not.
 *
 * ## Reuse boundary
 *
 * Reused (pure TS / shared tokens): `@quipulo/core`, `@quipulo/siyuan-client`,
 *   `@quipulo/ui/store/taskStore`, `@quipulo/ui/views/*`, `@quipulo/ui/app/{session,appHost}`,
 *   `@quipulo/ui/mobile/theme` (color tokens)
 * Rewritten: presentation layer (RN primitives), i.e. `ui.tsx` / `screens.tsx` here.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ActivityIndicator, BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { installAssetUploader } from "./assetUploader";
import { CalendarTab } from "./calendarTab";
import { AddSheet, ConnectScreen, viewIcon } from "./screens";
import { store as kv, secret } from "./storage";
import { BottomTabs, SettingsScreen, TODO_TAB_BAR_H, TodoHome } from "./tabs";
import { TaskSheet } from "./taskSheet";
import { DoneRow, EmptyState, GroupHeader, Icon, Skeleton, TaskRow, TopBar } from "./ui";

/* ── Styles ──────────────────────────────────────────────────────────────
 * Placed at the **top** of the file (not after components): referencing it inside components is use-before-define.
 * Although safe at runtime (component render happens after module init), `ts/no-use-before-define`
 * catches it via TDZ rules — raising the constant beats disabling the rule.
 */
const s = StyleSheet.create({
    fab: {
        /**
         * Flattened: **no drop shadow**.
         *
         * It used to float via shadow(0.28)+elevation 6 — card vocabulary.
         * Floating surfaces are expressed via position + solid color, not shadow; shadows look especially dirty on a white canvas.
         * Also tightened the radius from 28 to 12: circular FABs are Material vocabulary; squarer corners fit a document-like layout better.
         */
        position: "absolute", right: S.gutter, width: 52, height: 52, borderRadius: 12,
        backgroundColor: C.brand, alignItems: "center", justifyContent: "center",
    },
    snack: {
        position: "absolute", left: S.gutter, right: S.gutter, backgroundColor: C.snackBg,
        borderRadius: S.radius, paddingHorizontal: S.gutter, paddingVertical: 12,
        flexDirection: "row", alignItems: "center", gap: 12,
    },
});

const SMART: { id: ViewId; label: string }[] = [
    { id: "today", label: "今天" },
    { id: "tomorrow", label: "明天" },
    { id: "next7", label: "未来 7 天" },
    { id: "inbox", label: "收集箱" },
    { id: "all", label: "全部" },
    { id: "done", label: "已完成" },
];

const TITLE_OF: Partial<Record<string, string>> = Object.fromEntries(SMART.map(x => [x.id, x.label]));

/**
 * Distance the FAB moves up when a Snackbar appears.
 *
 * Material FAB spec: move **up** when coexisting with a Snackbar, not hide.
 * Value = Snackbar height (paddingVertical 12×2 + one 15dp text line ≈ 44) + visual gap.
 */
const FAB_ABOVE_SNACK = 64;

export default function App() {
    return (
        <SafeAreaProvider>
            <StatusBar style="dark" />
            <Root />
        </SafeAreaProvider>
    );
}

function Root() {
    const [conn, setConn] = useState<Conn | null | undefined>(undefined);

    const connectTo = async (c: Conn): Promise<void> => {
        await saveConn(kv, c, secret);
        installTransport(c);
        installAssetUploader(c);
        setConn(c);
    };

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const c = await loadConn(kv, secret);
            if (cancelled) { return; }
            if (c) {
                installTransport(c);
                installAssetUploader(c);
            }
            setConn(c);
        })();
        return () => { cancelled = true; };
    }, []);

    if (conn === undefined) {
        return (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: C.bg }}>
                <ActivityIndicator color={C.brand} />
            </View>
        );
    }
    if (conn === null) {
        return (
            <ConnectScreen
                initial={null}
                onConnected={(c) => { void connectTo(c); }}
            />
        );
    }
    return <Tasks
        assets={{ baseUrl: conn.baseUrl, token: conn.token }}
        onDisconnect={() => { void clearConn(kv, secret); setConn(null); }}
    />;
}

function Tasks({ onDisconnect, assets }: { onDisconnect: () => void; assets: { baseUrl: string; token: string } | null }) {
    const insets = useSafeAreaInsets();
    const [snack, setSnack] = useState<{ text: string; undo?: () => void } | null>(null);
    const snackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /**
     * Three bottom icons (user request): To-dos / Calendar / Settings.
     *
     * "To-dos" isn't a task list but a **list index page** (To Do look: colored icon + name + count);
     * tap a list to see its tasks; the top-bar ☰ becomes "back to list index" inside a list.
     */
    const [tab, setTab] = useState<TabId>("todos");
    /** Coming from calendar ＋, carry that day as due date */
    const [addDue, setAddDue] = useState<string | null>(null);
    const [onHome, setOnHome] = useState(true);
    const [add, setAdd] = useState(false);
    const [detail, setDetail] = useState<{ id: string; title: string } | null>(null);
    const [lists, setLists] = useState<string[]>([]);
    /**
     * **Incomplete** count per list (the number on the right of a row).
     *
     * Returned in the same query as `lists`: splitting into two spans snapshots (`load`/`counts` hit this before),
     * and isn't needed — names and numbers come from the same SQL.
     */
    const [listCounts, setListCounts] = useState<Record<string, number>>({});

    /**
     * Android hardware back key → detail back to list.
     *
     * Why only this spot needs a handler: drawer and new-task panel are `<Modal>`, so the system routes back
     * to their `onRequestClose`; the detail is now a **bottom sheet `<Modal>`** (`taskSheet.tsx`, which has its own
     * `onRequestClose`), but it's an overlay, not a stack — after closing the overlay, back must return to the system
     * (exit app or go to previous page), not conjure a "detail" history entry.
     *
     * Historically required: detail used to be a **full-screen `<View>`**; without intercepting, back
     * **exited the app immediately** (on device: editing title then pressing back returned to home and lost the uncommitted rename).
     *
     * Returning `true` means "consumed"; after the detail closes it's no longer registered, so back returns to the system
     * (exit app), which is what Android list pages should do.
     */
    useEffect(() => {
        if (!detail) { return; }
        const sub = BackHandler.addEventListener("hardwareBackPress", () => {
            setDetail(null);
            return true;
        });
        return () => sub.remove();
    }, [detail]);

    const toast = useCallback((text: string, undo?: () => void) => {
        setSnack({ text, undo });
        if (snackTimerRef.current) { clearTimeout(snackTimerRef.current); }
        // 5 seconds (design doc: slower on phone than mouse; Material suggests 4–10s)
        snackTimerRef.current = setTimeout(setSnack, 5000, null);
    }, []);

    /* ── Data layer: **same** store as plugin/old shell (optimistic overlay + reconciliation) ── */
    const hostRef = useRef<{ store: TaskStore; host: ReturnType<typeof buildAppViewHost> } | null>(null);
    if (hostRef.current === null) {
        const host = buildAppViewHost({
            openDetail: id => setDetail({ id, title: "" }),
            openBlock: id => toast(`任务在思源里：${id.slice(0, 8)}…`),
            toast: m => toast(m),
        });
        const store = createTaskStore({
            today: () => host.today(),
            loadWithCounts: async (v, t) => host.loadWithCounts(v, t),
            now: () => host.nowStamp(),
            onMutateError: e => toast((e?.message || "操作失败").slice(0, 120)),
        });
        store.setView("today");
        void store.refresh();
        hostRef.current = { store, host };
    }
    const { store, host } = hostRef.current;

    // Use version as snapshot (`items()` returns a new array each time; using it directly loops renders)
    useSyncExternalStore(fn => store.subscribe(fn), () => store.version());

    const view = store.getView();
    const tasks = store.items();
    const counts = store.counts() as unknown as Record<string, number>;
    const status = store.status();

    // Detail title: look up in current list (`ViewTask` has title; detail attrs don't)
    const detailTask = detail ? tasks.find(t => t.id === detail.id) : null;
    const detailTitle = detailTask?.title ?? detail?.title ?? "";

    /**
     * Rename — **via `mutate` (optimistic update)**, not "write then refresh".
     *
     * Why: SiYuan writes take ~2.5s to become visible to SQL (hard constraint noted at top of `taskStore`).
     * "Write then refresh immediately" fetches the **old title** and leaves it in the list — on device: rename
     * succeeded in detail and DB, but the list still showed the old title, **only visible after app restart**. From the user's view: "didn't save".
     *
     * Other detail writes (date / priority / done / delete) still go `onChanged` → refresh and hit the same
     * snag; wiring the whole detail into store's pending overlay is not wired yet.
     */
    const onRename = useCallback((id: string, title: string) => {
        const t = tasks.find(x => x.id === id);
        if (!t) { return; }
        void store.mutate(id, { ...t, title }, async () => host.renameTask(id, title));
    }, [store, tasks, host]);

    /**
     * After the panel closes, the keyboard must dismiss too.
     *
     * Why `AddSheet` can't do it alone: its `Keyboard.dismiss()` runs in the Modal's **own
     * window**, and the Modal unmounts in the same tick — IME never sees it. Emulator test: panel closed,
     * task row rendered, but GBoard still covered the lower half (Maestro only sees the top window, reporting
     * "text not visible" when the row was right there).
     *
     * Repeating it on the main window layer works — rooted in one invariant: **no panel open means no keyboard**.
     */
    useEffect(() => {
        if (!add) {
            Keyboard.dismiss();
        }
    }, [add]);

    useEffect(() => {
        void host.listsWithCounts()
            .then((rows) => {
                setLists(rows.map(r => r.name));
                setListCounts(Object.fromEntries(rows.map(r => [r.name, r.count])));
            })
            .catch(() => { setLists([]); setListCounts({}); });
    }, [host, view]);

    /** Check off one: **compute result locally first** (optimistic), then write — UI doesn't wait for the slow index */
    const onToggle = useCallback((t: ViewTask) => {
        const after: ViewTask = { ...t, done: t.done ? null : host.nowStamp() };
        void store.mutate(t.id, after, async () => host.toggleDone(t.id));
        toast(t.done ? "已取消完成" : `已完成「${t.title || "无标题"}」`, () => {
            const back: ViewTask = { ...after, done: t.done ?? null };
            void store.mutate(t.id, back, async () => host.toggleDone(t.id));
        });
    }, [store, host, toast]);

    /** Data for list index page (used by To-dos home; the drawer used the same, now removed) */
    const homeItems: HomeEntry[] = useMemo(() => [
        ...SMART.map(x => ({ id: x.id, label: x.label, group: "智能清单", count: counts[x.id], icon: () => viewIcon(x.id) })),
        ...(lists.length
            ? lists.map(l => ({
                    id: `list:${l}`,
                    label: l,
                    group: "我的清单",
                    // Leave undefined for 0 — the UI's `it.count ? … : null` hides 0s,
                    // and a screen full of "0" is noise, not information
                    count: listCounts[l] || undefined,
                    // Lists use a container icon, not tag — `#` is a tag and `~` is a list
                    icon: () => Icon.folder({ size: 20, color: C.dim }),
                }))
            : []),
    ], [lists, counts, listCounts]);

    const overdue = view === "today" ? tasks.filter(t => t.overdue) : [];
    const rest = view === "today" ? tasks.filter(t => !t.overdue) : tasks;
    const title = view.startsWith("list:") ? view.slice(5) : (TITLE_OF[view] ?? "结绳");

    /*
     * Detail is a **bottom sheet** over the list — no longer a full-screen page.
     * P0 is "capture → see today → check off"; the list is home turf, and dismissing a sheet costs one downward swipe with context intact.
     */
    const sheet = detail ? (
        <TaskSheet
            host={host}
            id={detail.id}
            assets={assets}
            title={detailTitle}
            lists={lists}
            onClose={() => setDetail(null)}
            onChanged={() => void store.refresh()}
            onRename={onRename}
            toast={toast}
        />
    ) : null;

    return (
        <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
            {/*
             * Top-bar right side is **deliberately empty**.
             *
             * It used to be a ⋮ "More", but its onPress was **the same action** as ☰ on the left (open drawer) —
             * that's not "More", it's a lying affordance: users tap twice to find out it's the same thing, then stop trusting icons.
             * Until sorting/filtering exists, no button goes here.
             */}
            {/* Only one list index (To-dos home), so there's no ☰ drawer anymore; inside a list use the back arrow */}
            {tab === "todos"
                ? onHome
                    ? <TopBar title="待办" />
                    : <TopBar title={title} onBack={() => setOnHome(true)} />
                : null}

            {!(tab === "todos" && !onHome) ? null : status.state === "loading" ? (
                <Skeleton />
            ) : status.state === "error" ? (
                <EmptyState title="取数失败" hint={status.error} actionLabel="重试" onAction={() => void store.refresh()} />
            ) : tasks.length === 0 ? (
                <EmptyState
                    title={view === "done" ? "还没有已完成的任务" : "这里没有任务"}
                    hint={view === "today" ? "放松一下吧" : undefined}
                    actionLabel={view === "done" ? undefined : "记一笔"}
                    onAction={view === "done" ? undefined : () => setAdd(true)}
                />
            ) : (
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 96 }}>
                    {overdue.length > 0 ? (
                        <>
                            <GroupHeader text={`逾期 ${overdue.length}`} tone="overdue" />
                            {overdue.map(t => (
                                <TaskRow key={t.id} task={t} today={host.today()} onToggle={onToggle} onOpen={id => setDetail({ id, title: t.title })} />
                            ))}
                            {rest.length > 0 ? <GroupHeader text={`今天 ${rest.length}`} /> : null}
                        </>
                    ) : null}
                    {rest.map(t => (
                        <TaskRow key={t.id} task={t} today={host.today()} onToggle={onToggle} onOpen={id => setDetail({ id, title: t.title })} />
                    ))}
                    {view === "today" && (counts.done ?? 0) > 0 ? (
                        <DoneRow count={counts.done} onPress={() => store.setView("done")} />
                    ) : null}
                </ScrollView>
            )}

            {/* ★ To-dos tab home: list index page (To Do look) — same data source as the drawer */}
            {tab === "todos" && onHome ? (
                <TodoHome
                    items={homeItems}
                    active={view}
                    onPick={(id) => {
                        if (id.startsWith("list:") || SMART.some(x => x.id === id)) {
                            store.setView(id as ViewId);
                            void store.refresh();
                        }
                        setOnHome(false);
                    }}
                    onAddList={() => toast("新建清单：下次做（要先想清清单建在思源哪一层）")}
                />
            ) : null}

            {/* Touch month view (round one): desktop keyboard/wheel interactions aren't ported to phone */}
            {tab === "calendar" ? (
                <CalendarTab
                    host={host}
                    store={store}
                    today={host.today()}
                    onOpen={t2 => setDetail({ id: t2.id, title: t2.title })}
                    onToggle={onToggle}
                    onAdd={(day) => { setAddDue(day); setAdd(true); }}
                />
            ) : null}

            {tab === "settings" ? (
                <SettingsScreen
                    name="结绳"
                    mail={assets?.baseUrl ?? ""}
                    baseUrl={assets?.baseUrl ?? ""}
                    onDisconnect={onDisconnect}
                />
            ) : null}

            <View style={{ paddingBottom: insets.bottom }}>
                <BottomTabs active={tab} onPick={(id) => { setTab(id); if (id === "todos") setOnHome(true); }} />
            </View>

            {/*
             * FAB: brand-red, one-hand reachable.
             *
             * ★ With a Snackbar it **moves up** instead of hiding — `!add && !snack` used to remove it entirely,
             *   meaning "no new tasks for 5 seconds after completing one": the most frequent entry yields to feedback.
             *   (That compromise came from WebView where the FAB touched a TabBar and overlapped; RN has no TabBar, so it paid for nothing.)
             */}
            {!add ? (
                <Pressable
                    testID="fab-add"
                    accessibilityLabel="记一笔"
                    onPress={() => setAdd(true)}
                    style={({ pressed }) => [
                        s.fab,
                        // ★ Must clear the bottom three-icon height: used to count only safe area + 24,
                        //   so after adding the bottom bar the FAB sat right on "Settings" (visible in screenshots).
                        { bottom: insets.bottom + TODO_TAB_BAR_H + 20 + (snack ? FAB_ABOVE_SNACK : 0) },
                        pressed && { opacity: 0.85 },
                    ]}
                >
                    {Icon.plus({ size: 26, color: C.onBrand })}
                </Pressable>
            ) : null}

            {/*
             * Close by **not rendering** (not keeping `visible`): both this and detail `TaskSheet`
             * are `<Modal>`, and with two Dialogs alive at once **detail sheet wouldn't open** (measured).
             * Residual keyboard is handled by AddSheet's blur + `Keyboard.dismiss()` and the `add`-change
             * effect below.
             */}
            {add ? <AddSheet
                host={host}
                lists={lists}
                initialDue={addDue}
                onClose={() => { setAdd(false); setAddDue(null); }}
                onCreated={(id, input) => {
                    /**
                     * ★ Optimistic insert, not "write then refresh".
                     *
                     * refresh hits the ~2.5s SQL visibility delay and fetches a snapshot **without it**;
                     * App-side `subscribe` is a no-op with no polling (`appHost.ts`), so no later refresh
                     * → users see "created but not in list/calendar".
                     * `store.add` puts it in the overlay, automatically removed once SQL catches up.
                     */
                    if (id) {
                        store.add(fromNewTask(id, input, host.today()));
                    } else {
                        void store.refresh(); // Write failed: pull UI back to truth
                    }
                }}
            /> : null}

            {sheet}

            <Snackbar snack={snack} onClose={() => setSnack(null)} />
        </View>
    );
}

function Snackbar({ snack, onClose }: { snack: { text: string; undo?: () => void } | null; onClose: () => void }) {
    const insets = useSafeAreaInsets();
    if (!snack) { return null; }
    return (
        <View testID="snackbar" style={[s.snack, { bottom: insets.bottom + 24 }]}>
            <Text style={{ flex: 1, color: C.onSnack, fontSize: F.body }} numberOfLines={2}>{snack.text}</Text>
            {snack.undo ? (
                <Pressable onPress={() => { snack.undo?.(); onClose(); }}>
                    <Text style={{ color: C.snackAction, fontSize: F.body, fontWeight: "600" }}>撤销</Text>
                </Pressable>
            ) : null}
        </View>
    );
}
