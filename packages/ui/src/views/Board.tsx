/**
 * Board: one list (or one priority) per column; cards can be dragged to other columns.
 *
 * **Drag = change attribute**, the core interaction that originally made QueryView feel inadequate:
 * in QueryView, to change a task's list you had to go back to the editor, find the block, place the cursor, then edit attributes.
 *
 * Visuals use flat surface layering (tinted column → white card → tinted chip), with all colors from theme variables:
 * column tint / chip backgrounds are mixed from semantic colors toward theme surfaces in `themeCss.ts`, so they follow theme switches automatically.
 */

import type { Priority } from "@quipulo/core/model/priority";
import type { DragEvent as ReactDragEvent } from "react";
import type { TaskStore } from "../store/taskStore";
import type { ViewHost } from "./host";
import type { BoardGroupBy, ViewTask } from "./model";
import { priorityKey } from "@quipulo/core/model/priority";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n/context";
import { color, columnTint, font, leading, muted, priorityBg, priorityColor, priorityText, radius, space, surface } from "../theme/tokens";
import { boardColumns, formatDue, groupTitle } from "./model";

export function Board({ tasks, today, host, store, onToggleDone }: {
    tasks: ViewTask[];
    today: string;
    host: ViewHost;
    /** Writes go through the store: apply locally first, then write to the database, then reconcile (see store/taskStore.ts) */
    store: TaskStore;
    /** Toggle done. Provided by TabApp — it also knows "what things look like after the change", which a view computing it locally would miss */
    onToggleDone: (task: ViewTask) => void;
}) {
    const i18n = useI18n();
    const { t } = i18n;
    const [by, setBy] = useState<BoardGroupBy>("list");
    const [dragId, setDragId] = useState<string | null>(null);
    const [overKey, setOverKey] = useState<string | null>(null);
    const [knownLists, setKnownLists] = useState<string[]>([]);
    const storeVersion = useSyncExternalStore(store.subscribe, store.version, store.version);
    const groups = boardColumns(tasks, knownLists, by);

    useEffect(() => {
        void host.lists().then(setKnownLists).catch(() => setKnownLists([]));
    }, [host, storeVersion]);

    /**
     * The dragged id is **read from dataTransfer**, not just React state.
     *
     * Relying on state alone is fragile: state updates wait for the next render, while drop reads the render-time closure.
     * Real drags happen across ticks so it happens to work, but if events land in the same tick it reads null.
     * dataTransfer exists for exactly this purpose.
     */
    const drop = (key: string, fromTransfer?: string) => {
        const id = fromTransfer || dragId;
        setDragId(null);
        setOverKey(null);
        if (!id) {
            return;
        }
        const t = tasks.find(x => x.id === id);
        if (!t) {
            return;
        }
        // ★ Optimistic: the card lands in the new column immediately instead of waiting for SiYuan's ~2.5s index delay
        if (by === "list") {
            void store.mutate(id, { ...t, list: key }, async () => host.setList(id, key));
        } else {
            const pri = key as Priority;
            void store.mutate(id, { ...t, priority: pri }, async () => host.setPriority(id, pri));
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
            <div style={{
                display: "flex", alignItems: "center", gap: space.sm, padding: `${space.md}px ${space.xl}px`,
                borderBottom: `1px solid ${surface.cardBorder}`, fontSize: font.small,
            }}>
                <span style={{ color: muted.color, marginRight: space.xs }}>{t("board.groupBy")}</span>
                {(["list", "priority"] as BoardGroupBy[]).map((m) => {
                    const active = by === m;
                    return (
                        <a
                            key={m}
                            data-quipulo-board-by={m}
                            onClick={() => setBy(m)}
                            style={{
                                cursor: "pointer", color: "inherit", textDecoration: "none",
                                padding: `${space.xs}px ${space.md}px`, borderRadius: radius.pill,
                                background: active ? surface.chipNeutralBg : "transparent",
                                fontWeight: active ? 600 : 400, opacity: active ? 1 : muted.normal,
                            }}
                        >
                            {m === "list" ? t("board.byList") : t("board.byPriority")}
                        </a>
                    );
                })}
                <span style={{ flex: 1 }} />
                <span style={{ color: muted.color, fontSize: font.micro }}>
                    {t("board.dragHint", { target: by === "list" ? t("board.targetList") : t("board.targetPriority") })}
                </span>
            </div>

            <div
                data-quipulo-board={by}
                style={{
                    flex: 1, overflowX: "auto", overflowY: "hidden", display: "flex", alignItems: "flex-start",
                    gap: space.lg, padding: `${space.md}px ${space.xl}px ${space.xl}px`,
                }}
            >
                {groups.map((g) => {
                    const tone = (by === "priority" ? g.key : "none") as Priority;
                    const colored = by === "priority" && tone !== "none";
                    const over = overKey === g.key;
                    return (
                        <div
                            key={g.key}
                            data-quipulo-col={g.key || "__none__"}
                            onDragOver={(e) => { e.preventDefault(); setOverKey(g.key); }}
                            onDragLeave={() => setOverKey(k => (k === g.key ? null : k))}
                            onDrop={(e) => {
                                e.preventDefault();
                                drop(g.key, e.dataTransfer?.getData("text/plain") || undefined);
                            }}
                            style={{
                                flex: "0 0 264px", display: "flex", flexDirection: "column",
                                background: over ? surface.drop : columnTint[tone],
                                borderRadius: radius.xl, minHeight: 96, maxHeight: "100%",
                            }}
                        >
                            <div style={{
                                display: "flex", alignItems: "center", gap: space.sm,
                                padding: `${space.md}px ${space.md}px ${space.xs}px`,
                            }}>
                                <span style={{
                                    display: "inline-flex", alignItems: "center", gap: space.sm,
                                    minWidth: 0, flex: "0 1 auto",
                                    padding: `${space.xs}px ${space.md}px`, borderRadius: radius.pill,
                                    background: colored ? priorityBg[tone] : surface.chipNeutralBg,
                                    color: colored ? priorityText[tone] : "inherit",
                                    fontSize: font.small, fontWeight: 600,
                                }}>
                                    {colored && (
                                        <span style={{
                                            flex: "0 0 auto", width: 7, height: 7, borderRadius: "50%",
                                            background: priorityColor[tone],
                                        }} />
                                    )}
                                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                        {groupTitle(g, i18n)}
                                    </span>
                                </span>
                                <span style={{ flex: "0 0 auto", color: muted.color, fontWeight: 400, fontSize: font.small }}>
                                    {g.tasks.length}
                                </span>
                            </div>
                            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: `0 ${space.sm}px ${space.sm}px` }}>
                                {g.tasks.map(t => (
                                    <Card
                                        key={t.id} task={t} today={today} host={host}
                                        showPriority={by === "list"}
                                        dragging={dragId === t.id} onToggleDone={onToggleDone}
                                        onDragStart={(e) => {
                                            // Real drags must put data in dataTransfer, otherwise browsers may not treat it as a drag
                                            // dataTransfer is guaranteed non-null in dragstart (both DOM spec and types)
                                            e.dataTransfer.setData("text/plain", t.id);
                                            e.dataTransfer.effectAllowed = "move";
                                            setDragId(t.id);
                                        }}
                                        onDragEnd={() => { setDragId(null); setOverKey(null); }}
                                    />
                                ))}
                                {g.tasks.length === 0 && (
                                    <div style={{ padding: space.lg, textAlign: "center", color: muted.color, fontSize: font.small }}>
                                        {t("board.dropHere")}
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function Card({ task, today, host, showPriority, dragging, onDragStart, onDragEnd, onToggleDone }: {
    task: ViewTask;
    today: string;
    host: ViewHost;
    /** When grouped by list, cards show a priority chip; when grouped by priority the column already conveys it, so don't repeat */
    showPriority: boolean;
    dragging: boolean;
    onDragStart: (e: ReactDragEvent) => void;
    onDragEnd: () => void;
    onToggleDone: (task: ViewTask) => void;
}) {
    const i18n = useI18n();
    const { t } = i18n;
    const due = formatDue(task, today, i18n);
    const hasPriorityChip = showPriority && task.priority !== "none";
    const showMeta = hasPriorityChip || Boolean(due) || Boolean(task.repeat) || task.hasReminder;
    return (
        <div
            draggable
            data-quipulo-card={task.id}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onClick={() => host.openDetail(task.id)}
            style={{
                background: surface.card, border: `1px solid ${surface.cardBorder}`,
                borderRadius: radius.xl, padding: space.lg, marginBottom: space.sm,
                boxShadow: surface.cardShadow, cursor: "grab", opacity: dragging ? 0.4 : 1,
            }}
        >
            <div style={{ display: "flex", gap: space.sm, alignItems: "flex-start" }}>
                {/* Checkbox: complete directly on the card. stopPropagation is required —
                    letting it reach the card also opens the document (on real devices it opened a tab after checking) */}
                <input
                    type="checkbox"
                    data-quipulo-card-check={task.id}
                    checked={task.done !== null}
                    title={task.done ? t("task.doneAt", { at: task.done }) : t("task.markDone")}
                    aria-label={task.done ? t("task.uncheckAria", { title: task.title || t("task.untitled") }) : t("task.checkAria", { title: task.title || t("task.untitled") })}
                    style={{ flex: "0 0 auto", marginTop: space.hair, cursor: "pointer", accentColor: "var(--b3-theme-primary)" }}
                    onClick={e => e.stopPropagation()}
                    onChange={() => onToggleDone(task)}
                />
                <span style={{
                    flex: 1, minWidth: 0, fontSize: font.title, fontWeight: 500, lineHeight: leading.tight, wordBreak: "break-word",
                    textDecoration: task.done ? "line-through" : undefined,
                    opacity: task.done ? muted.normal : 1,
                }}>{task.title}</span>
            </div>
            {showMeta && (
                <div style={{
                    display: "flex", flexWrap: "wrap", alignItems: "center", gap: space.xs,
                    marginTop: space.sm, fontSize: font.micro,
                }}>
                    {hasPriorityChip && (
                        <span data-quipulo-pri-chip={task.priority} style={{
                            padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.sm, lineHeight: leading.tight,
                            background: priorityBg[task.priority], color: priorityText[task.priority], fontWeight: 600,
                        }}>
                            {t(priorityKey(task.priority))}
                        </span>
                    )}
                    {due && (
                        <span
                            data-overdue-text={task.overdue ? "1" : undefined}
                            style={{
                                padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.sm, lineHeight: leading.tight,
                                background: task.overdue ? surface.chipDangerBg : surface.chipNeutralBg,
                                color: task.overdue ? color.dangerText : "inherit",
                                fontWeight: task.overdue ? 600 : 400,
                            }}
                        >
                            {task.overdue ? t("task.overdue", { due }) : due}
                        </span>
                    )}
                    {task.repeat && <span title={t("task.repeatTitle")} style={{ color: muted.color }}>↻</span>}
                    {task.hasReminder && <span title={t("task.reminder")} style={{ color: muted.color }}>🔔</span>}
                </div>
            )}
        </div>
    );
}
