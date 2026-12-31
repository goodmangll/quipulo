/**
 * React root inside the Tab: the main area.
 *
 * The canvas is a full-screen Tab rather than a Dock — boards need multiple side-by-side columns and the calendar needs a 7-column grid, which a sidebar can't fit.
 * Navigation is not in the Tab: it lives in SiYuan's left dock (`NavDock`), switching views via `host.currentView /
 * subscribeView`; the Tab only renders according to the current view.
 *
 * ## This component is intentionally thin now
 *
 * "Snapshot + local uncommitted changes + derivations + write lifecycle" all live in `store/taskStore.ts`.
 * This only creates the store, re-renders with the store, and turns interactions into store calls.
 *
 * Previously this logic was scattered in this file (11 states/refs tangled with rendering),
 * so every new in-view writable action needed nearly identical code again —
 * board, calendar and matrix never got it, so every drag waited for SiYuan's ~2.5s index delay.
 */

import type { TaskStore } from "../store/taskStore";
import type { ViewHost, ViewId } from "./host";
import type { ViewTask } from "./model";
import type { SmartListId } from "./query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n/context";
import { belongsTo, createTaskStore } from "../store/taskStore";
import { font, muted, radius, space, surface } from "../theme/tokens";
import { Board } from "./Board";
import { Calendar } from "./Calendar";
import { ErrorState, LoadingState } from "./DataState";
import { VIEW_TABS } from "./host";
import { Icon } from "./icons";
import { Matrix } from "./Matrix";
import { isLocalId } from "./model";
import { smartListIds } from "./query";
import { Stats } from "./Stats";
import { editorChangeToViewTask } from "./taskEditorHost";
import { SMART_LIST_MAX_WIDTH, TaskList } from "./TaskList";
import { deleteTasksWithUndo } from "./undoDelete";

export function TabApp({ host, initialView = "today" }: { host: ViewHost; initialView?: ViewId }) {
    const i18n = useI18n();
    const { t, tp } = i18n;
    const [today, setToday] = useState(() => host.today());
    const todayRef = useRef(today);
    todayRef.current = today;

    /** Build the store once; rebuild only when host changes */
    const storeRef = useRef<{ store: TaskStore; host: ViewHost } | null>(null);
    if (storeRef.current === null || storeRef.current.host !== host) {
        const store = createTaskStore({
            today: () => host.today(),
            loadWithCounts: async (view, t) => host.loadWithCounts(view, t),
            now: () => host.nowStamp(),
            onMutateError: e => host.toast?.((e?.message || t("error.operationFailed")).slice(0, 160)),
        });
        // The source of truth for the current view is the left dock: align with it when the Tab mounts, falling back to the caller's initialView
        store.setView(host.currentView?.() ?? initialView);
        void store.refresh();
        storeRef.current = { store, host };
    }
    const store = storeRef.current.store;

    // Re-read the date periodically so a tab left open overnight switches views at midnight.
    useEffect(() => {
        const syncDay = (): void => {
            const next = host.today();
            if (next !== todayRef.current) {
                todayRef.current = next;
                setToday(next);
                void store.refresh();
            }
        };
        const timer = window.setInterval(syncDay, 30_000);
        return () => { window.clearInterval(timer); };
    }, [host, store]);

    // Left dock switches view → store follows (cross-React-root; this is the only sync point)
    useEffect(() => host.subscribeView?.(view => store.setView(view)), [host, store]);

    // External changes (edits made in SiYuan) → debounced refresh via the store
    useEffect(() => {
        if (!host.subscribe) {
            return;
        }
        return host.subscribe(() => store.pokeKernelChange());
    }, [host, store]);

    // External task writes (block menu, title menu, task doc bar, task promotion) → apply to the optimistic overlay immediately
    useEffect(() => {
        if (!host.subscribeLocalWrites) {
            return;
        }
        return host.subscribeLocalWrites((intent) => {
            if (intent.kind === "cancel") {
                store.cancelExternal(intent.id);
                return;
            }
            if (intent.kind === "add") {
                if (belongsTo(intent.after, store.getView(), today)) {
                    store.add(intent.after);
                }
                return;
            }
            if (intent.kind === "remove") {
                if (store.items().some(t => t.id === intent.id)) {
                    store.observeExternal(intent.id, null);
                }
                return;
            }
            const known = store.items().find(t => t.id === intent.id);
            if (!known) {
                return;
            }
            const after = intent.kind === "toggleDone"
                ? { ...known, done: known.done ? null : host.nowStamp() }
                : editorChangeToViewTask(known, {
                        attrsPatch: intent.attrsPatch,
                        title: intent.title,
                        tags: intent.tags,
                    }, today);
            store.observeExternal(intent.id, after);
        });
    }, [host, store, today]);

    // Subscribe to the store: re-render when it changes.
    // Use the version number as the snapshot — items() returns a new array each time, which would re-render forever.
    useSyncExternalStore(
        fn => store.subscribe(fn),
        () => store.version(),
    );

    const view = store.getView();
    const tasks = store.items();
    const counts = store.counts();
    const status = store.status();

    // Publish sidebar counts (with local optimistic overlays) to the left dock, so the two sides don't disagree from separate SQL queries
    useEffect(() => {
        host.publishCounts?.(counts);
    }, [host, counts]);

    const onToggleDone = useMemo(() => (task: ViewTask) => {
        if (isLocalId(task.id)) {
            return; // Placeholder row has no kernel id yet, so it can't be written
        }
        // Compute locally "what it looks like after the change" — this one object determines
        // what the UI immediately becomes and which lists/counts this change affects
        const after = { ...task, done: task.done ? null : host.nowStamp() };
        void store.mutate(task.id, after, async () => host.toggleDone(task.id));
    }, [store, host]);

    const current = VIEW_TABS.find(t => t.id === view);
    const [refreshing, setRefreshing] = useState(false);
    const refreshNow = useCallback(async (): Promise<void> => {
        if (refreshing) {
            return;
        }
        setRefreshing(true);
        try {
            await store.refresh();
        } finally {
            setRefreshing(false);
        }
    }, [refreshing, store]);

    return (
        <div className="quipulo-tab" data-state={status.state} style={{ display: "flex", height: "100%", overflow: "hidden", background: "var(--b3-theme-background)" }}>
            <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                <header style={{ display: "flex", justifyContent: "center", borderBottom: `1px solid ${surface.cardBorder}` }}>
                    <div
                        data-quipulo-list-header-column={isSmartList(view) ? "1" : undefined}
                        style={{
                            display: "flex", alignItems: "center", gap: space.md,
                            padding: `${space.md}px ${space.xl}px`,
                            width: "100%",
                            maxWidth: isSmartList(view) ? SMART_LIST_MAX_WIDTH : undefined,
                            boxSizing: "border-box",
                        }}
                    >
                        <strong style={{ display: "inline-flex", alignItems: "center", gap: space.sm, fontSize: font.title, fontWeight: 600 }}>
                            {current && <Icon name={current.icon} />}
                            {current ? t(current.labelKey) : view}
                        </strong>
                        {/*
                          * Header counts and the list use the **same data source** (both from the store),
                          * so "0 completed" with the sidebar showing 1 can't happen again.
                          *
                          * But **not for the calendar**: it queries by month separately, and these counts are global, which misleads
                          * (on real devices: "Calendar 1 item" but no cell drawn). The calendar provides its own month count.
                          */}
                        {view !== "calendar" && (
                            <span style={{ fontSize: font.small, color: muted.color }} data-quipulo-count={tasks.length}>
                                {status.state === "ready" ? tp("items", tasks.length, { count: tasks.length }) : ""}
                            </span>
                        )}
                        <span style={{ flex: 1 }} />
                        <a
                            aria-busy={refreshing}
                            style={{
                                fontSize: font.small, color: muted.color,
                                cursor: refreshing ? "default" : "pointer",
                                opacity: refreshing ? 0.55 : 1,
                                padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.pill, background: surface.chipNeutralBg,
                            }}
                            onClick={() => { void refreshNow(); }}
                        >
                            {t("action.refresh")}
                        </a>
                    </div>
                </header>

                {status.state === "error" && tasks.length > 0 && (
                    <ErrorState
                        message={t("error.loadFailed", { detail: status.error })}
                        onRetry={() => { void refreshNow(); }}
                        busy={refreshing}
                    />
                )}
                {status.state === "error" && tasks.length === 0 ? (
                    <ErrorState
                        message={t("error.loadFailed", { detail: status.error })}
                        onRetry={() => { void refreshNow(); }}
                        busy={refreshing}
                    />
                ) : status.state === "loading" && tasks.length === 0 ? (
                    <LoadingState />
                ) : (isSmartList(view) || view === "board" || view === "matrix") && !store.viewReady() && tasks.length === 0 ? (
                    <LoadingState />
                ) : isSmartList(view) ? (
                    <TaskList view={view} tasks={tasks} today={today} host={host} store={store}
                        onChanged={() => void store.refresh()}
                        onCreate={async input => store.create(input, async () => host.createTask(input))}
                        onToggleDone={onToggleDone}
                        onDelete={(task) => { deleteTasksWithUndo([task], store, host, i18n); }} />
                ) : view === "board" ? (
                    <Board tasks={tasks} today={today} host={host} store={store} onToggleDone={onToggleDone} />
                ) : view === "calendar" ? (
                    <Calendar today={today} host={host} store={store} onToggleDone={onToggleDone} />
                ) : view === "matrix" ? (
                    <Matrix tasks={tasks} today={today} host={host} store={store} onToggleDone={onToggleDone} />
                ) : view === "stats" ? (
                    <Stats today={today} host={host} refreshKey={store.baseVersion()} />
                ) : (
                    <div style={{ padding: space.xxl, fontSize: font.base, color: muted.color }}>
                        {t("view.placeholder", { view: current ? t(current.labelKey) : view })}
                    </div>
                )}
            </main>
        </div>
    );
}

function isSmartList(v: ViewId): v is SmartListId {
    return (smartListIds() as string[]).includes(v);
}
