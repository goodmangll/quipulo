/**
 * The "task bar" at the top of a task document — only appears when `custom-quipulo-task=1`.
 *
 * ## Visual design (why it looks like this)
 *
 * 1. **One checkbox does two jobs**: it's the universal visual convention that "tasks are checkable",
 *    and it's also the complete button (click once to complete).
 * 2. **Left 3px color rail** carries the persistent "this kind of document" signal + state (overdue red / today primary / done gray),
 *    without taking a row or background, and without competing with the title's hierarchy.
 * 3. **Meta info uses small text + dot separators** (`today 09:00 · ●high · @life · ↻daily`); only what deserves emphasis
 *    gets color (overdue red, today bold, priority color dot), the rest stays muted — scanning sees state first.
 * 4. **Single editing entry**: the summary itself is clickable (click a field to open the edit dialog focused on that field), and the row end has only
 *    an "Edit task" button opening the same dialog — no second editor growing in the info bar, and no sidebar.
 *
 * Data fetching and copy reuse the view/list pure functions (`toMeta` + `panelFormat` summaries),
 * so what shows here is **always consistent** with list rows and the task edit dialog.
 */
import type { TaskDocOption, TaskLocation, TaskNotebook } from "./host";
import type { TaskDocField, TaskEditorChange, TaskEditorFocus } from "./TaskEditorDialog";
import { toMeta } from "@quipulo/core/model/attrs";
import { isAllDay } from "@quipulo/core/model/date";
import { useState } from "react";
import { useI18n } from "../i18n/context";
import {
    dueSummary, listSummary, prioritySummary, remindSummary, repeatSummary,
} from "../panel/panelFormat";
import { color, font, muted, priorityBg, priorityColor, priorityText, radius, space, surface } from "../theme/tokens";
import { notebookOptionLabel } from "./notebookDisplay";
import { TaskEditorDialog } from "./TaskEditorDialog";

export interface TaskDocBarProps {
    /** Task document attributes (custom-quipulo-*) */
    attrs: Record<string, string>;
    /** Document title (title input in the edit dialog) */
    title?: string;
    /** Today as `yyyyMMdd` (provided by host, same timezone basis as the list) */
    today: string;
    /** Task document id (hidden from the parent-document picker) */
    taskId?: string;
    /** Toggle done / undone */
    onToggleDone: () => void;
    /** Subtask completion progress; omit when there are none (every inch of this row should carry information) */
    childProgress?: { done: number; total: number };
    /** Tag names (passed when the host can read them, for summary and edit dialog) */
    tags?: string[];
    /** Optional notebooks (notebook picker in the edit dialog) */
    notebooks?: TaskNotebook[];
    /** Current task notebook / parent document / whether it can be moved */
    location?: TaskLocation | null;
    /** Documents in a notebook for the parent-document picker */
    loadDocuments?: (notebookId: string) => Promise<TaskDocOption[]>;
    /** Lazily loaded list names (called once when the edit dialog opens) */
    onLoadLists?: () => Promise<string[]>;
    /** Subtask rows in the dialog (shares the same dialog capability as list/calendar) */
    loadChildTasks?: () => Promise<{ id: string; title: string }[]>;
    onAddSubTask?: (title: string) => Promise<void>;
    /** Commit dialog changes at once; omitted = read-only display */
    onSave?: (change: TaskEditorChange) => Promise<void>;
    /** Restore an abandoned task; omitted = no restore action */
    onRestore?: () => void | Promise<void>;
}

/** Overdue = not done and due date already passed (same criterion as list row `overdue · …`) */
function isOverdue(due: string | undefined, today: string): boolean {
    if (!due) {
        return false;
    }
    return (isAllDay(due) ? due : due.slice(0, 8)) < today;
}

/** Date color: overdue heaviest, today next, the rest muted */
function dueTone(due: string | undefined, today: string, done: boolean): React.CSSProperties {
    if (!due || done) {
        return {};
    }
    if (isOverdue(due, today)) {
        return { color: color.dangerText, fontWeight: 600 };
    }
    if ((isAllDay(due) ? due : due.slice(0, 8)) === today) {
        return { fontWeight: 600 };
    }
    return {};
}

/** `yyyyMMdd` → `MM-DD` (the bar only needs "when completed", year unnecessary) */
function shortDay(stamp: string | undefined): string {
    return stamp && stamp.length >= 8 ? `${stamp.slice(4, 6)}-${stamp.slice(6, 8)}` : (stamp ?? "");
}

/** Color of the left rail — expresses both "this is a task document" and state */
function railColor(due: string | undefined, today: string, done: boolean, pri: string): string {
    if (done) {
        return "var(--b3-border-color)";
    }
    const day = due ? (isAllDay(due) ? due : due.slice(0, 8)) : "";
    if (day && day < today) {
        return color.dangerText;
    }
    if (pri === "1") return priorityColor.high;
    if (pri === "2") return priorityColor.medium;
    if (pri === "3") return priorityColor.low;
    return "var(--b3-theme-primary)";
}

/**
 * One field on the info bar.
 *
 * In read-only mode it stays the original `<span>` (identical appearance/tests); when editable it becomes
 * a real `<button aria-haspopup="dialog">` with hover outline and tooltip, keyboard-focusable,
 * opening the same full edit dialog focused on that field.
 */
function DocChip({ id, editable, label, title, style, onClick, children }: {
    id: string;
    editable: boolean;
    label?: string;
    title?: string;
    style?: React.CSSProperties;
    onClick?: (button: HTMLButtonElement) => void;
    children: React.ReactNode;
}) {
    const [hover, setHover] = useState(false);
    if (!editable) {
        return <span data-quipulo-docbar={id} style={style}>{children}</span>;
    }
    return (
        <button
            type="button"
            data-quipulo-docbar={id}
            data-quipulo-docbar-edit={id}
            aria-haspopup="dialog"
            aria-label={label}
            title={title}
            onClick={(e) => { onClick?.(e.currentTarget); }}
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            style={{
                fontFamily: "inherit", fontSize: "inherit", lineHeight: "inherit",
                display: "inline-flex", alignItems: "center", cursor: "pointer",
                border: "1px solid transparent", padding: `0 ${space.xs}px`, margin: 0,
                background: "transparent", color: "inherit", borderRadius: radius.sm,
                ...style,
                ...(hover ? { boxShadow: `inset 0 0 0 1px ${surface.cardBorder}` } : {}),
            }}
        >
            {children}
        </button>
    );
}

export function TaskDocBar({
    attrs, title = "", today, onToggleDone, childProgress, tags = [], notebooks, location, loadDocuments, taskId,
    onLoadLists, loadChildTasks, onAddSubTask, onSave, onRestore,
}: TaskDocBarProps): React.ReactElement {
    const i18n = useI18n();
    const { t } = i18n;
    const m = toMeta(attrs);
    const done = !!m.done;
    const abandoned = m.abandoned;
    const [restoring, setRestoring] = useState(false);
    const [restoreError, setRestoreError] = useState("");
    const due = dueSummary(m.due, today, i18n);
    const pri = prioritySummary(m.pri, i18n);
    const list = listSummary(m.list);
    const repeat = repeatSummary(attrs["custom-quipulo-repeat"], i18n);
    const remind = remindSummary((m.remind ?? []).length, i18n);
    const bare = !due && !list && !repeat && !remind && !attrs["custom-quipulo-pri"] && tags.length === 0;
    const editable = typeof onSave === "function";
    const [editorFocus, setEditorFocus] = useState<TaskEditorFocus | null>(null);

    const openEditor = (focus: TaskEditorFocus): void => {
        if (editable) {
            setEditorFocus(focus);
        }
    };
    const ariaFor = (field: TaskDocField): string => t("docbar.editFieldAria", { field: t(
        field === "due" ? "panel.field.due"
            : field === "priority" ? "panel.field.pri"
                : field === "list" ? "panel.field.list"
                    : field === "repeat" ? "panel.field.repeat"
                        : field === "remind" ? "panel.field.remind"
                            : "panel.field.tags",
    ) });

    return (
        <div
            className="quipulo-docbar"
            data-state={done ? "done" : abandoned ? "abandoned" : "open"}
            data-quipulo-docbar-editable={editable ? "1" : undefined}
            style={{
                margin: `0 0 ${space.md}px`,
                // ★ Align to the **body text column**: SiYuan puts its text column indent in `--b3-protyle-padding-left`
                //   (measured 96px on real devices; title uses marginLeft while body uses paddingLeft).
                //   Subtract 13px so the rail hangs outside the column (like a margin note) and the checkbox lines up with the title text's left edge (measured: 378 vs 378).
                marginLeft: "calc(var(--b3-protyle-padding-left, 0px) - 13px)",
                paddingRight: "var(--b3-protyle-padding-right, 0px)",
            }}
        >
            <div
                style={{
                    display: "flex",
                    alignItems: "center",
                    gap: space.sm,
                    flexWrap: "wrap",
                    // Color rail: 3px vertical bar = "this is a task document" + state
                    borderLeft: `3px solid ${railColor(m.due, today, done, attrs["custom-quipulo-pri"] ?? "")}`,
                    padding: `${space.xs}px ${space.sm}px`,
                    paddingLeft: space.lg,
                    borderRadius: radius.lg,
                    background: done ? "transparent" : surface.card,
                    borderTop: done ? undefined : `1px solid ${surface.cardBorder}`,
                    borderRight: done ? undefined : `1px solid ${surface.cardBorder}`,
                    borderBottom: done ? undefined : `1px solid ${surface.cardBorder}`,
                    fontSize: font.small,
                    lineHeight: "22px",
                    opacity: done ? 0.72 : 1,
                }}
            >
                {/* Checkbox = "this is a task" + "complete" (click once to toggle) */}
                <button
                    type="button"
                    data-quipulo-docbar="check"
                    data-checked={done ? "1" : undefined}
                    title={done ? t("peek.uncomplete") : t("task.markDone")}
                    aria-pressed={done}
                    onClick={onToggleDone}
                    style={{
                        flex: "0 0 auto",
                        width: 15,
                        height: 15,
                        padding: 0,
                        borderRadius: radius.md,
                        cursor: "pointer",
                        border: done ? "none" : "1.5px solid var(--b3-border-color)",
                        background: done ? "var(--b3-theme-primary)" : "transparent",
                        color: color.onPrimary,
                        fontSize: font.micro,
                        lineHeight: "15px",
                        display: "grid",
                        placeItems: "center",
                    }}
                >
                    {done ? "✓" : ""}
                </button>

                {abandoned && (
                    <span data-quipulo-docbar="abandoned" style={{ color: muted.color }}>{t("docbar.abandoned")}</span>
                )}
                {abandoned && onRestore && (
                    <button
                        type="button"
                        data-quipulo-docbar="restore"
                        disabled={restoring}
                        onClick={() => {
                            if (restoring) {
                                return;
                            }
                            setRestoring(true);
                            setRestoreError("");
                            void Promise.resolve(onRestore()).catch((e: unknown) => {
                                setRestoreError((e as Error)?.message || t("error.operationFailed"));
                            }).finally(() => { setRestoring(false); });
                        }}
                        style={{
                            border: `1px solid ${surface.cardBorder}`, background: surface.card, color: "inherit",
                            cursor: restoring ? "default" : "pointer", borderRadius: radius.sm,
                            fontSize: font.micro, padding: `0 ${space.xs}px`, fontFamily: "inherit",
                        }}
                    >
                        {t("docbar.restore")}
                    </button>
                )}
                {restoreError && <span role="alert" style={{ color: color.dangerText, fontSize: font.micro }}>{restoreError}</span>}
                {done ? (
                    <span data-quipulo-docbar="due" style={{ color: muted.color }}>
                        {t("docbar.completedAt", { date: shortDay(m.done) })}
                    </span>
                ) : due && (
                    <DocChip
                        id="due"
                        editable={editable}
                        label={ariaFor("due")}
                        title={ariaFor("due")}
                        style={dueTone(m.due, today, done)}
                        onClick={() => openEditor("due")}
                    >
                        {isOverdue(m.due, today) ? t("task.overdue", { due }) : due}
                    </DocChip>
                )}
                {pri && m.pri !== "none" && (
                    <DocChip
                        id="pri"
                        editable={editable}
                        label={ariaFor("priority")}
                        title={ariaFor("priority")}
                        onClick={() => openEditor("priority")}
                        style={{
                            gap: space.xs, opacity: done ? 0.8 : 1,
                            background: priorityBg[m.pri],
                            color: priorityText[m.pri],
                            padding: `0 ${space.sm}px`, borderRadius: radius.sm, fontWeight: 600,
                        }}
                    >
                        <i style={{
                            width: 6, height: 6, borderRadius: "50%", display: "inline-block",
                            background: priorityColor[m.pri] ?? "var(--b3-border-color)",
                        }} />
                        {pri}
                    </DocChip>
                )}
                {list && (
                    <DocChip
                        id="list"
                        editable={editable}
                        label={ariaFor("list")}
                        title={ariaFor("list")}
                        onClick={() => openEditor("list")}
                        style={{ background: surface.chipNeutralBg, padding: `0 ${space.sm}px`, borderRadius: radius.sm }}
                    >
                        @{list}
                    </DocChip>
                )}
                {location && (
                    <DocChip
                        id="notebook"
                        editable={editable}
                        label={t("docbar.editFieldAria", { field: t("calendar.notebookLabel") })}
                        title={t("docbar.editFieldAria", { field: t("calendar.notebookLabel") })}
                        onClick={() => openEditor("notebook")}
                        style={{ color: muted.color }}
                    >
                        {notebookOptionLabel({ name: location.notebookName, icon: location.notebookIcon })}
                    </DocChip>
                )}
                {tags.length > 0 && (
                    <DocChip
                        id="tags"
                        editable={editable}
                        label={ariaFor("tags")}
                        title={ariaFor("tags")}
                        onClick={() => openEditor("tags")}
                        style={{ color: muted.color }}
                    >
                        #{tags.join(" #")}
                    </DocChip>
                )}
                {repeat && (
                    <DocChip
                        id="repeat"
                        editable={editable}
                        label={ariaFor("repeat")}
                        title={ariaFor("repeat")}
                        onClick={() => openEditor("repeat")}
                        style={{ color: muted.color }}
                    >
                        ↻ {repeat}
                    </DocChip>
                )}
                {remind && (
                    <DocChip
                        id="remind"
                        editable={editable}
                        label={ariaFor("remind")}
                        title={ariaFor("remind")}
                        onClick={() => openEditor("remind")}
                        style={{ color: muted.color }}
                    >
                        🔔 {remind}
                    </DocChip>
                )}
                {childProgress && childProgress.total > 0 && (
                    <span
                        data-quipulo-docbar="child"
                        title={t("docbar.childTitle", { done: childProgress.done, total: childProgress.total })}
                        style={{
                            color: childProgress.done === childProgress.total ? color.chartDone : undefined,
                            opacity: childProgress.done === childProgress.total ? 1 : muted.normal,
                        }}
                    >
                        ⤷ {childProgress.done}/{childProgress.total}
                    </span>
                )}
                {bare && <span style={{ color: muted.color }}>{t("docbar.bare")}</span>}
                {editable && (
                    <>
                        <span style={{ flex: 1 }} />
                        <button
                            type="button"
                            data-quipulo-docbar-edit-btn="1"
                            aria-haspopup="dialog"
                            aria-label={t("editor.editButton")}
                            onClick={() => openEditor("title")}
                            style={{
                                border: `1px solid ${surface.cardBorder}`, background: surface.card, color: "inherit",
                                cursor: "pointer", fontFamily: "inherit", fontSize: font.micro,
                                lineHeight: "22px", padding: `0 ${space.md}px`, borderRadius: radius.pill,
                                fontWeight: 600,
                            }}
                        >
                            {t("editor.editButton")}
                        </button>
                    </>
                )}
            </div>

            {editorFocus && onSave && (
                <TaskEditorDialog
                    key={editorFocus}
                    attrs={attrs}
                    title={title}
                    today={today}
                    tags={tags}
                    notebooks={notebooks}
                    location={location}
                    loadDocuments={loadDocuments}
                    selfDocId={taskId}
                    onLoadLists={onLoadLists}
                    loadChildTasks={loadChildTasks}
                    onAddSubTask={onAddSubTask}
                    initialFocus={editorFocus}
                    onSave={onSave}
                    onClose={() => setEditorFocus(null)}
                />
            )}
        </div>
    );
}
