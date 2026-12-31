/**
 * Four quadrants (Eisenhower matrix).
 *
 * **Dragging only changes priority, not dates** — deliberately:
 * "Urgent" is derived from the due date, so dragging a task left-to-right while also changing its due date
 * would make an unstated decision for the user. Either say so explicitly or don't do it. We choose "change importance only"
 * and state that clearly in the UI.
 */

import type { Priority } from "@quipulo/core/model/priority";
import type { TaskStore } from "../store/taskStore";
import type { ViewHost } from "./host";
import type { Quadrant, ViewTask } from "./model";
import { useState } from "react";
import { useI18n } from "../i18n/context";
import { color, font, muted, radius, space, surface } from "../theme/tokens";
import { formatDue, matrixCell, quadrantLabel } from "./model";

const ORDER: Quadrant[] = ["q1", "q2", "q3", "q4"];
const HINTS: Record<Quadrant, "matrix.hint.q1" | "matrix.hint.q2" | "matrix.hint.q3" | "matrix.hint.q4"> = {
    q1: "matrix.hint.q1",
    q2: "matrix.hint.q2",
    q3: "matrix.hint.q3",
    q4: "matrix.hint.q4",
};

export function Matrix({ tasks, today, host, store, onToggleDone }: {
    tasks: ViewTask[];
    today: string;
    host: ViewHost;
    /** Writes go through the store: apply locally first, then write to the database, then reconcile */
    store: TaskStore;
    /** Toggle done; provided by TabApp (only it knows which lists/counts this change affects) */
    onToggleDone: (task: ViewTask) => void;
}) {
    const i18n = useI18n();
    const { t } = i18n;
    const [dragId, setDragId] = useState<string | null>(null);
    const [over, setOver] = useState<Quadrant | null>(null);

    const buckets: Record<Quadrant, ViewTask[]> = { q1: [], q2: [], q3: [], q4: [] };
    for (const t of tasks) {
        buckets[matrixCell(t, today)].push(t);
    }

    const drop = (q: Quadrant, fromTransfer?: string) => {
        const id = fromTransfer || dragId;
        setDragId(null);
        setOver(null);
        if (!id) return;
        // Dropped into either "important" quadrant → high priority; into the other two → clear priority
        const important = q === "q1" || q === "q2";
        const pri: Priority = important ? "high" : "none";
        const t = tasks.find(x => x.id === id);
        if (!t) return;
        void store.mutate(id, { ...t, priority: pri }, async () => host.setPriority(id, pri));
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
            <div style={{ padding: `${space.md}px ${space.xl}px`, borderBottom: `1px solid ${surface.cardBorder}`, fontSize: font.micro, color: muted.color }}>
                {t("matrix.axisHint")}
                <strong style={{ marginLeft: space.xs }}>{t("matrix.dragHint")}</strong>
            </div>
            <div style={{
                flex: 1, minHeight: 0, display: "grid",
                gridTemplateColumns: "1fr 1fr", gridTemplateRows: "1fr 1fr", gap: space.lg, padding: space.xl,
            }} data-quipulo-matrix="1">
                {ORDER.map(q => (
                    <div
                        key={q}
                        data-quipulo-quad={q}
                        onDragOver={(e) => { e.preventDefault(); setOver(q); }}
                        onDragLeave={() => setOver(v => (v === q ? null : v))}
                        onDrop={(e) => { e.preventDefault(); drop(q, e.dataTransfer?.getData("text/plain") || undefined); }}
                        style={{
                            borderRadius: radius.xl, display: "flex", flexDirection: "column", minHeight: 0,
                            background: over === q ? surface.drop : surface.column,
                        }}
                    >
                        <div style={{ padding: `${space.md}px ${space.lg}px ${space.xs}px`, fontSize: font.small, fontWeight: 600 }}>
                            {quadrantLabel(q, i18n)}
                            <span style={{ fontWeight: 400, color: muted.color, marginLeft: space.sm }}>{buckets[q].length}</span>
                            <div style={{ fontWeight: 400, fontSize: font.micro, color: muted.color }}>{t(HINTS[q])}</div>
                        </div>
                        <div style={{ flex: 1, overflowY: "auto", padding: `0 ${space.md}px ${space.md}px` }}>
                            {buckets[q].map(task => (
                                <div
                                    key={task.id}
                                    draggable
                                    data-quipulo-card={task.id}
                                    onDragStart={(e) => {
                                        e.dataTransfer?.setData("text/plain", task.id);
                                        setDragId(task.id);
                                    }}
                                    onDragEnd={() => { setDragId(null); setOver(null); }}
                                    onClick={() => host.openDetail(task.id)}
                                    style={{
                                        fontSize: font.small, padding: `${space.sm}px ${space.md}px`, marginBottom: space.sm, borderRadius: radius.xl,
                                        background: surface.card, border: `1px solid ${surface.cardBorder}`, boxShadow: surface.cardShadow,
                                        cursor: "grab", opacity: dragId === task.id ? 0.4 : 1,
                                        display: "flex", gap: space.sm,
                                    }}
                                >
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
                                    <span style={{ flex: 1, wordBreak: "break-word", color: task.overdue ? color.dangerText : undefined }}>{task.title}</span>
                                    {task.day && (
                                        <span style={{ fontSize: font.micro, color: muted.color, whiteSpace: "nowrap" }}>
                                            {formatDue(task, today, i18n)}
                                        </span>
                                    )}
                                </div>
                            ))}
                            {buckets[q].length === 0 && (
                                <div style={{ textAlign: "center", color: muted.color, fontSize: font.micro, padding: space.md }}>{t("matrix.dropHere")}</div>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
