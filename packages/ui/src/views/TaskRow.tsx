/**
 * One task row.
 *
 * Reused only within views — row click opens the shared task editor when `onEdit` is supplied,
 * otherwise falls back to `host.openDetail`. Its job is "see at a glance whether it matters":
 * left color bar = priority, overdue in red.
 */

import type { TaskStore } from "../store/taskStore";
import type { ViewHost } from "./host";
import type { ViewTask } from "./model";
import type { RowMenuItem } from "./rowMenu";
import { priorityKey } from "@quipulo/core/model/priority";
import { useRef, useState } from "react";
import { useI18n } from "../i18n/context";
import { color, font, leading, muted, priorityBg, priorityColor, priorityText, radius, space, surface } from "../theme/tokens";
import { emptyTitleStyle, titleTextStyle } from "./InlineTitle";
import { formatDue, isLocalId } from "./model";
import { RowMenu } from "./RowMenu";
import { applyRowMenuItem, dispatchRowMenuItem, optimisticRowMenuAfter } from "./rowMenuActions";

/**
 * Indentation per subtask level.
 *
 * **Not part of the spacing scale** — it encodes hierarchy, not whitespace: spacing can be adjusted freely,
 * but indent width must stay stable, or the same tree looks uneven at different depths.
 */
const INDENT = 18;

/** Minimum list width for the single-line row; narrower widths fall back to the two-line layout */
export const ROW_WIDE_MIN_WIDTH = 640;

export function TaskRow({ task, today, host, onToggleDone, lists = [], onChanged, depth = 1, childCount = 0, collapsed = false, onToggleCollapse, onEdit, onDelete, wide = false, store }: {
    task: ViewTask;
    today: string;
    host: ViewHost;
    /**
     * Toggle done / undone.
     *
     * Passes the whole task (not just id): the caller must **immediately** remove it from the list and
     * sidebar counts, not wait for SiYuan's ~1.3s index delay (measured on real devices).
     */
    onToggleDone: (task: ViewTask) => void;
    /** Existing list names (used by "Move to list" in the row's "⋯") */
    lists?: string[];
    /** Notify the list to reload after attribute changes — otherwise the row still shows old values */
    onChanged?: () => void;
    /** 1 = top-level task, 2 = subtask… (subtask=subdocument; hierarchy comes from document paths) */
    depth?: number;
    /** Direct subtask count */
    childCount?: number;
    collapsed?: boolean;
    onToggleCollapse?: () => void;
    /** Click row body: open the unified task edit dialog. Omitted falls back to `host.openDetail` */
    onEdit?: () => void;
    /** Delete task (host delayed delete + undo toast); omitted falls back to old row menu action */
    onDelete?: (task: ViewTask) => void;
    /** Wide list: title + metadata share one line; narrow lists fall back to the stacked layout */
    wide?: boolean;
    /** Shared store: route row menu writes through its optimistic overlay instead of waiting for SQL index */
    store?: TaskStore;
}) {
    const i18n = useI18n();
    const { t } = i18n;
    const dueText = formatDue(task, today, i18n);
    const hasMeta = task.priority !== "none" || !!dueText || !!task.list || childCount > 0
        || !!task.repeat || task.hasReminder || task.tags.length > 0;
    const titleStyle: React.CSSProperties = {
        ...titleTextStyle(),
        flex: 1, minWidth: 0,
        ...(wide
            ? { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const, wordBreak: "normal" as const }
            : {}),
    };
    /** Local placeholder row (kernel hasn't returned id yet): display only, no click/check/drag/edit */
    const local = isLocalId(task.id);
    const [menuOpen, setMenuOpen] = useState(false);
    const [hover, setHover] = useState(false);
    const [focused, setFocused] = useState(false);
    const moreRef = useRef<HTMLButtonElement>(null);
    /**
     * When the trailing "⋯" appears.
     *
     * `focused` is not decoration: with hover-only reveal, **keyboard users can't see this entry at all**
     * (unreachable by mouse means nonexistent). So the button stays in the DOM, just transparent,
     * and appears when Tab focuses it (see `opacity` + `pointerEvents` below).
     */
    const showActions = hover || focused || menuOpen;
    const rowRef = useRef<HTMLDivElement>(null);

    /** An item was picked → hand to the action dispatch layer (decides which host method and error reporting) */
    const pick = async (item: RowMenuItem): Promise<void> => {
        // Close the menu first: actions round-trip through the kernel (hundreds of ms); a hanging menu looks frozen
        setMenuOpen(false);
        if (item.id === "act:delete" && onDelete) {
            onDelete(task);
            return;
        }
        if (store) {
            const after = optimisticRowMenuAfter(task, item, today);
            if (after !== undefined) {
                try {
                    await store.mutate(task.id, after, async () => dispatchRowMenuItem(host, task, item, i18n), { rethrow: true });
                } catch (e) {
                    host.toast?.(i18n.t("error.actionPrefix", { detail: (e as Error).message || i18n.t("error.operationFailed") }));
                }
                return;
            }
        }
        await applyRowMenuItem(host, task, item, i18n);
        onChanged?.();
    };
    return (
        <div
            ref={rowRef}
            className="quipulo-row"
            data-quipulo-task={task.id}
            data-overdue={task.overdue ? "1" : undefined}
            style={{ borderBottom: `1px solid ${surface.cardBorder}` }}
        >
            <div
                data-quipulo-row-head={task.id}
                data-quipulo-row-layout={wide ? "wide" : "stacked"}
                role="button"
                tabIndex={local ? -1 : 0}
                aria-label={task.title || t("task.untitled")}
                onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) {
                        return;
                    }
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (!local) {
                            if (onEdit) {
                                onEdit();
                            } else {
                                host.openDetail(task.id);
                            }
                        }
                    }
                }}
                style={{
                    display: "flex", alignItems: wide ? "center" : "flex-start", gap: space.md,
                    // Subtask indent — hierarchy comes from document paths (position is relationship)
                    paddingTop: wide ? space.sm : space.md,
                    paddingRight: space.xl,
                    paddingBottom: wide ? space.sm : space.md,
                    paddingLeft: space.xl + (depth - 1) * INDENT,
                    cursor: local ? "default" : "pointer",
                    pointerEvents: local ? "none" : undefined,
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "var(--b3-list-hover)"; setHover(true); }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; setHover(false); }}
                onClick={() => { if (local) { return; } if (onEdit) { onEdit(); } else { host.openDetail(task.id); } }}
            >
                {/* Expand/collapse subtasks */}
                {childCount > 0 ? (
                    <a
                        data-quipulo-fold={task.id}
                        title={collapsed ? t("task.expandChildren", { count: childCount }) : t("task.collapseChildren")}
                        style={{ flex: "0 0 auto", width: 12, marginTop: wide ? 0 : space.hair, fontSize: font.micro, color: muted.color, cursor: "pointer" }}
                        onClick={(e) => { e.stopPropagation(); onToggleCollapse?.(); }}
                    >
                        {collapsed ? "▸" : "▾"}
                    </a>
                ) : (
                    <span style={{ flex: "0 0 auto", width: 12 }} />
                )}
                {/* Left color bar = priority. ★ Color **must not** convey information alone (WCAG 1.4.1),
                so the meta row below also has a matching high/medium/low text badge. */}
                <span
                    data-quipulo-pri-bar={task.priority}
                    title={t("task.priority", { value: t(priorityKey(task.priority)) })}
                    style={{
                        flex: "0 0 auto", width: 3, alignSelf: wide ? "center" : "stretch", borderRadius: radius.xs,
                        height: wide ? "1.35em" : undefined,
                        background: priorityColor[task.priority], marginTop: wide ? 0 : space.hair,
                    }}
                />
                {/* ★ Task=document: documents have no checkbox, so this checkbox is **ours**;
                it writes custom-quipulo-done (not SiYuan's native [X]) */}
                <input
                    type="checkbox"
                    data-quipulo-check={task.id}
                    checked={task.done !== null}
                    disabled={local}
                    title={task.done ? t("task.doneAt", { at: task.done }) : t("task.markDone")}
                    aria-label={task.done ? t("task.uncheckAria", { title: task.title || t("task.untitled") }) : t("task.checkAria", { title: task.title || t("task.untitled") })}
                    style={{ flex: "0 0 auto", marginTop: wide ? 0 : space.hair, cursor: "pointer" }}
                    onClick={e => e.stopPropagation()}
                    onChange={() => { onToggleDone(task); }}
                />
                <div
                    data-quipulo-row-main="1"
                    style={{
                        flex: 1, minWidth: 0,
                        display: "flex", flexDirection: wide ? "row" : "column",
                        alignItems: wide ? "center" : "stretch",
                        gap: wide ? space.md : 0,
                    }}
                >
                    <div style={{ flex: wide ? "1 1 0%" : undefined, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
                            {task.pinned && <span title={t("task.pinnedTitle")} style={{ flex: "0 0 auto", marginRight: space.xs }}>📌</span>}
                            <div
                                data-quipulo-row-title="1"
                                title={wide ? (task.title || t("list.unnamed")) : undefined}
                                style={titleStyle}
                            >
                                {task.title || <span style={emptyTitleStyle}>{t("list.unnamed")}</span>}
                            </div>
                        </div>
                    </div>
                    {hasMeta && (
                        /* ★ Note: **don't use container opacity** for "secondary" here —
                        parent opacity washes out the red overdue text too (real-device axe: 3.77:1, below AA).
                        So give each child subdued styling individually; the overdue one stays full strength. */
                        <div
                            data-quipulo-row-meta="1"
                            style={{
                                fontSize: font.micro,
                                marginTop: wide ? 0 : space.xs,
                                display: "flex", gap: space.xs, alignItems: "center", flexWrap: "wrap",
                                justifyContent: wide ? "flex-end" : "flex-start",
                                flex: wide ? "0 1 auto" : undefined,
                                maxWidth: wide ? "55%" : undefined,
                                minWidth: 0,
                            }}
                        >
                            {task.priority !== "none" && (
                                <span data-quipulo-pri-text={task.priority} title={t("task.priority", { value: t(priorityKey(task.priority)) })}
                                    style={{
                                        color: priorityText[task.priority], background: priorityBg[task.priority],
                                        fontWeight: 600, lineHeight: leading.tight,
                                        padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.sm,
                                    }}>
                                    {t(priorityKey(task.priority))}
                                </span>
                            )}
                            {dueText && (
                                <span data-overdue-text={task.overdue ? "1" : undefined}
                                    style={{
                                        background: task.overdue ? surface.chipDangerBg : surface.chipNeutralBg,
                                        color: task.overdue ? color.dangerText : "inherit",
                                        fontWeight: task.overdue ? 600 : 400, lineHeight: leading.tight,
                                        padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.sm,
                                    }}>
                                    {task.overdue ? t("task.overdue", { due: dueText }) : dueText}
                                </span>
                            )}
                            {task.list && (
                                <span style={{
                                    background: surface.chipNeutralBg, lineHeight: leading.tight,
                                    padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.sm,
                                }}>@{task.list}</span>
                            )}
                            {childCount > 0 && <span title={t("task.childCountTitle")} style={{ color: muted.color }}>⤷ {childCount}</span>}
                            {task.repeat && <span title={t("task.repeatTitle")} style={{ color: muted.color }}>↻</span>}
                            {task.hasReminder && <span title={t("task.reminder")} style={{ color: muted.color }}>🔔</span>}
                            {task.tags.map(tag => (
                                <span key={tag} data-quipulo-tag={tag} style={{ color: muted.color }}>#{tag}</span>
                            ))}
                        </div>
                    )}
                </div>
                {/* The trailing "⋯" — TickTick puts it right here (the one users circled).
                "Open document" no longer takes its own text link: it's in the menu. Every extra permanent entry at the row end
                adds noise to every row, and "Open document" isn't the most frequent action on the row anyway. */}
                <div style={{ flex: "0 0 auto", alignSelf: "center" }}>
                    <button
                        ref={moreRef}
                        type="button"
                        data-quipulo-row-more={task.id}
                        disabled={local}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        aria-label={t("task.moreActionsAria", { title: task.title || t("task.untitled") })}
                        title={t("task.moreActions")}
                        onFocus={() => setFocused(true)}
                        onBlur={() => setFocused(false)}
                        onClick={(e) => { e.stopPropagation(); setMenuOpen(v => !v); }}
                        style={{
                            border: "none", background: "transparent", cursor: "pointer",
                            color: "inherit", fontSize: font.base, lineHeight: leading.none,
                            padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.md,
                            // Revealed on hover/focus, but **never** with display:none — that would make it unreachable by Tab
                            opacity: local ? 0 : showActions ? 1 : 0,
                            pointerEvents: local || !showActions ? "none" : "auto",
                        }}
                    >
                        ⋯
                    </button>
                    {menuOpen && (
                        <RowMenu
                            task={task}
                            lists={lists}
                            anchor={moreRef.current}
                            onClose={() => setMenuOpen(false)}
                            onPick={(item) => { void pick(item); }}
                        />
                    )}
                </div>
            </div>
        </div>
    );
}
