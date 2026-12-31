/**
 * Task list view — Today / Tomorrow / Next 7 days / Inbox / All share this one.
 *
 * These smart lists differ **only in the SQL date condition** (see views/query.ts);
 * display and interaction are identical, so five separate components are unnecessary.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { TaskStore } from "../store/taskStore";
import type { TaskLocation, TaskLocationTarget, TaskNotebook, ViewHost, ViewId } from "./host";
import type { ViewTask } from "./model";
import type { CreateAnchor } from "./TaskCreateDialog";
import type { TaskEditorChange } from "./TaskEditorDialog";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n/context";
import { font, muted, space, surface } from "../theme/tokens";
import { EmptyState } from "./DataState";
import { isLocalId } from "./model";
import { TaskCreateDialog, useTaskCreateDraft } from "./TaskCreateDialog";
import { TaskEditorDialog, TaskEditorPlaceholder } from "./TaskEditorDialog";
import { applyTaskEditorChange, saveTaskEditorChange, taskAttrsFromViewTask } from "./taskEditorHost";
import { ROW_WIDE_MIN_WIDTH, TaskRow } from "./TaskRow";
import { buildTree } from "./tree";

/** Centered reading column for smart-list views (header, quick add, and rows share it) */
export const SMART_LIST_MAX_WIDTH = 880;

const noopSubscribe = (): (() => void) => () => {};
const zeroVersion = (): number => 0;

export function TaskList({ view, tasks, today, host, onChanged, onCreate, onToggleDone, onDelete, store }: {
    view: ViewId;
    tasks: ViewTask[];
    today: string;
    host: ViewHost;
    onChanged: () => void;
    /** Create (already parsed into a full NewTask) → caller first adds an optimistic placeholder in the store, then writes to the kernel */
    onCreate: (input: NewTask) => Promise<boolean> | void;
    onToggleDone: (task: ViewTask) => void;
    onDelete?: (task: ViewTask) => void;
    /** Shared store: editor saves and row menu actions update the list before SQL catches up */
    store?: TaskStore;
}) {
    const i18n = useI18n();
    const { t } = i18n;
    // Set of collapsed node ids. Expanded by default — collapsing is an explicit user choice
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
    const [notebooks, setNotebooks] = useState<TaskNotebook[]>([]);
    const [defaultLocation, setDefaultLocation] = useState<TaskLocationTarget | null>(null);
    const [createAnchor, setCreateAnchor] = useState<CreateAnchor | null>(null);
    const newInputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const [wideRows, setWideRows] = useState(() => {
        if (typeof window === "undefined") {
            return true;
        }
        return (window.innerWidth || 1200) >= ROW_WIDE_MIN_WIDTH;
    });
    const [editing, setEditing] = useState<{ task: ViewTask; attrs: Record<string, string>; location: TaskLocation | null; ready: boolean } | null>(null);
    /**
     * "Move to list" in the row's "⋯" menu needs to know the lists.
     *
     * Fetch once here rather than per row: dozens of rows on screen would mean dozens of kernel round trips.
     * Switching views remounts this, so it is not a session-long cache that can go stale.
     */
    const [lists, setLists] = useState<string[]>([]);
    const storeVersion = useSyncExternalStore(
        store ? store.subscribe : noopSubscribe,
        store ? store.version : zeroVersion,
        zeroVersion,
    );

    useEffect(() => {
        let alive = true;
        void host.lists()
            .then((names) => { if (alive) { setLists(names); } })
            // Failing to fetch lists should not break the list: a missing menu item beats a full-page error
            .catch(() => undefined);
        return () => { alive = false; };
    }, [host, storeVersion]);
    useLayoutEffect(() => {
        const el = listRef.current;
        if (!el) {
            return;
        }
        const applyWidth = (width: number): void => {
            if (Number.isFinite(width) && width > 0) {
                setWideRows(width >= ROW_WIDE_MIN_WIDTH);
            }
        };
        applyWidth(el.getBoundingClientRect().width || el.clientWidth);
        if (typeof ResizeObserver === "undefined") {
            const onResize = (): void => {
                applyWidth(el.getBoundingClientRect().width || el.clientWidth || window.innerWidth || 1200);
            };
            window.addEventListener("resize", onResize);
            return () => { window.removeEventListener("resize", onResize); };
        }
        const observer = new ResizeObserver((entries) => {
            const entry = entries[0];
            applyWidth(entry?.contentRect.width ?? el.getBoundingClientRect().width);
        });
        observer.observe(el);
        return () => { observer.disconnect(); };
    }, []);
    useEffect(() => {
        if (!host.notebooks) {
            return;
        }
        let alive = true;
        void host.notebooks().then((list) => { if (alive) { setNotebooks(list); } }).catch(() => { if (alive) { setNotebooks([]); } });
        return () => { alive = false; };
    }, [host]);
    useEffect(() => {
        if (!host.defaultLocation) {
            return;
        }
        let alive = true;
        void host.defaultLocation()
            .then((loc) => { if (alive) { setDefaultLocation(loc); } })
            .catch(() => { if (alive) { setDefaultLocation(null); } });
        return () => { alive = false; };
    }, [host]);
    const toggle = (id: string) => setCollapsed((prev) => {
        const next = new Set(prev);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
    });
    const openEditor = (task: ViewTask): void => {
        if (isLocalId(task.id)) {
            return;
        }
        // Show the modal shell immediately; hydrate attrs and location in parallel instead of blocking the click.
        const fallbackAttrs = taskAttrsFromViewTask(task);
        setEditing({ task, attrs: fallbackAttrs, location: null, ready: false });
        void Promise.all([
            host.attrsOf(task.id).catch(() => fallbackAttrs),
            host.locationOf ? host.locationOf(task.id).catch(() => null) : Promise.resolve(null),
        ]).then(([attrs, location]) => {
            setEditing(prev => (prev && prev.task.id === task.id
                ? { ...prev, attrs, location, ready: true }
                : prev));
        });
    };
    const saveEditing = async (change: TaskEditorChange): Promise<void> => {
        if (!editing) {
            return;
        }
        const previous = {
            attrs: editing.attrs,
            title: editing.task.title,
            tags: editing.task.tags,
            location: editing.location,
        };
        if (store) {
            await saveTaskEditorChange(store, host, editing.task, change, today, i18n, previous);
        } else {
            await applyTaskEditorChange(host, editing.task.id, change, i18n, previous);
            onChanged();
        }
        setEditing(null);
    };
    // Subtask=subdocument; hierarchy comes from document paths; parent first, children right after
    const nodes = buildTree(tasks, collapsed);
    // Tasks created in "Unscheduled" get no date; other smart lists apply their default date based on list semantics
    const dueForNew = view === "today" ? today
        : view === "tomorrow" ? addDaysStr(today, 1)
            : view === "next7" ? addDaysStr(today, 1)
                : null;
    const createDraft = useTaskCreateDraft({
        today,
        defaultStart: "",
        defaultDue: dueForNew ?? "",
        defaultLocation,
    });
    const resetCreateDraft = createDraft.reset;

    const openCreate = useCallback((): void => {
        const el = newInputRef.current;
        if (!el) {
            return;
        }
        const r = el.getBoundingClientRect();
        resetCreateDraft();
        setCreateAnchor({ x: r.left, y: r.top, w: r.width, h: r.height });
    }, [resetCreateDraft]);
    const handleNewTask = useCallback((): void => {
        // Completed hides the create input; leave a pending intent for the view-change effect.
        if (!newInputRef.current) {
            return;
        }
        host.consumeNewTask?.();
        openCreate();
    }, [host, openCreate]);
    useEffect(() => {
        window.addEventListener("quipulo:new-task", handleNewTask);
        return () => { window.removeEventListener("quipulo:new-task", handleNewTask); };
    }, [handleNewTask]);
    useEffect(() => {
        if (view !== "done" && host.consumeNewTask?.()) {
            openCreate();
        }
    }, [host, openCreate, view]);
    const closeCreate = useCallback((): void => {
        resetCreateDraft();
        setCreateAnchor(null);
    }, [resetCreateDraft]);
    const submitCreate = (): void => {
        const input = createDraft.buildInput();
        if (!input) {
            return;
        }
        const anchor = createAnchor;
        setCreateAnchor(null);
        const outcome = onCreate(input);
        if (outcome) {
            void outcome.then((ok) => {
                if (ok) {
                    resetCreateDraft();
                    return;
                }
                // Keep the draft and reopen on failure instead of throwing away what the user typed.
                if (anchor) {
                    setCreateAnchor(anchor);
                }
            });
        } else {
            resetCreateDraft();
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%", alignItems: "center" }}>
            <div
                data-quipulo-list-column="1"
                style={{
                    display: "flex", flexDirection: "column", flex: 1, minHeight: 0,
                    width: "100%", maxWidth: SMART_LIST_MAX_WIDTH, boxSizing: "border-box",
                }}
            >
                {view !== "done" && (
                    <div style={{ borderBottom: `1px solid ${surface.cardBorder}` }}>
                        <div style={{ display: "flex", alignItems: "center", gap: space.sm, padding: `${space.md}px ${space.xl}px` }}>
                            <span style={{ color: muted.color }}>+</span>
                            <input
                                ref={newInputRef}
                                readOnly
                                className="b3-text-field"
                                data-quipulo-new="1"
                                aria-label={t("quickAdd.aria.newTask")}
                                style={{ flex: 1, fontSize: font.base, cursor: "pointer" }}
                                placeholder={t("quickAdd.placeholder")}
                                onClick={openCreate}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        openCreate();
                                    }
                                }}
                            />
                        </div>
                    </div>
                )}
                {createAnchor && (
                    <TaskCreateDialog
                        today={today}
                        anchor={createAnchor}
                        defaultDay={dueForNew ?? today}
                        title={createDraft.title}
                        onTitleChange={createDraft.setTitle}
                        fields={createDraft.fields}
                        hint={createDraft.hint}
                        onPatchFields={createDraft.patchFields}
                        lists={lists}
                        notebooks={host.notebooks ? notebooks : undefined}
                        documents={host.documents}
                        defaultLocation={defaultLocation}
                        onSubmit={submitCreate}
                        onCancel={closeCreate}
                    />
                )}
                <div ref={listRef} style={{ flex: 1, overflowY: "auto" }} data-quipulo-list={view}>
                    {nodes.length === 0 ? (
                        <EmptyState message={t("list.emptyHere")} />
                    ) : (
                        nodes.map(n => (
                            <TaskRow
                                key={n.task.id}
                                task={n.task}
                                today={today}
                                host={host}
                                onToggleDone={onToggleDone}
                                lists={lists}
                                onChanged={onChanged}
                                depth={n.depth}
                                childCount={n.childCount}
                                collapsed={n.collapsed}
                                onToggleCollapse={() => toggle(n.task.id)}
                                onEdit={() => { openEditor(n.task); }}
                                onDelete={onDelete}
                                wide={wideRows}
                                store={store}
                            />
                        ))
                    )}
                </div>
                {editing && !editing.ready && <TaskEditorPlaceholder />}
                {editing && editing.ready && (
                    <TaskEditorDialog
                        key={editing.task.id}
                        attrs={editing.attrs}
                        title={editing.task.title}
                        today={today}
                        tags={editing.task.tags}
                        notebooks={host.notebooks ? notebooks : undefined}
                        location={editing.location}
                        loadDocuments={host.documents}
                        selfDocId={editing.task.id}
                        initialFocus="title"
                        loadChildTasks={async () => host.childTasks(editing.task.id)}
                        onAddSubTask={async (title) => { await host.addSubTask(editing.task.id, title); }}
                        onOpenDoc={() => host.openDetail(editing.task.id)}
                        onLoadLists={async () => host.lists()}
                        onSave={saveEditing}
                        onClose={() => setEditing(null)}
                    />
                )}
            </div>
        </div>
    );
}

/** Add days to `yyyyMMdd` (for list task creation; tolerates invalid input) */
function addDaysStr(day: string, n: number): string {
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(4, 6));
    const d = Number(day.slice(6, 8));
    const t = new Date(y, m - 1, d + n);
    const p = (v: number) => String(v).padStart(2, "0");
    return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}`;
}
