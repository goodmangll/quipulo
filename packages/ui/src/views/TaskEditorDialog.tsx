/**
 * Full task edit dialog (Google Calendar-style hierarchy, but only fields that actually exist in Quipulo).
 *
 * - Draft editing: all changes stay in a local draft and commit once on "Save"; cancel/close discards them.
 * - Body is not edited here: task = SiYuan document, so the body stays with SiYuan's native editor.
 * - Shares `panelActions` pure patch rules (dates, recurrence, reminder shifts, etc.) with views/calendar.
 */

import type { Priority } from "@quipulo/core/model/priority";
import type { PresetId } from "@quipulo/core/model/repeat";
import type { Patch } from "../panel/panelActions";
import type { TaskDocOption, TaskLocation, TaskNotebook } from "./host";
import { ATTR } from "@quipulo/core/model/attrs";
import { isAllDay, parseDate } from "@quipulo/core/model/date";
import { priorityKey } from "@quipulo/core/model/priority";
import { parseQuickAdd } from "@quipulo/core/model/quickAdd";
import { fromPreset, PRESETS } from "@quipulo/core/model/repeat";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import {
    patchAllDay, patchDue, patchList, patchPriority, patchRange, patchRemindAdd, patchRemindClear,
    patchRemindPreset, patchRemindRemove, patchRepeatClear, patchRepeatPreset, REMIND_PRESETS,
} from "../panel/panelActions";
import { color, font, leading, muted, priorityBg, priorityColor, priorityText, radius, space, surface } from "../theme/tokens";
import { showActionToast } from "./ActionToast";
import { Combobox, DateField, TimeField } from "./FormControls";
import { addMinutes } from "./model";
import { notebookOptionLabel } from "./notebookDisplay";
import { TaskLocationFields } from "./TaskLocationFields";

export type TaskDocField = "due" | "priority" | "list" | "repeat" | "remind" | "tags";
export type TaskEditorFocus = TaskDocField | "notebook" | "title";

export interface TaskEditorChange {
    title?: string;
    attrsPatch?: Record<string, string>;
    tags?: string[];
    notebookId?: string;
    parentDocId?: string | null;
}

export interface TaskEditorDialogProps {
    attrs: Record<string, string>;
    title: string;
    today: string;
    tags: string[];
    lists?: string[];
    onLoadLists?: () => Promise<string[]>;
    notebooks?: TaskNotebook[];
    location?: TaskLocation | null;
    /** Load documents of one notebook for the optional parent-document picker */
    loadDocuments?: (notebookId: string) => Promise<TaskDocOption[]>;
    /** Current task document id; hidden from the parent-document picker */
    selfDocId?: string;
    initialFocus?: TaskEditorFocus;
    /** Optional: load/add subtasks (shared by list, calendar, and document task bar editors) */
    loadChildTasks?: () => Promise<{ id: string; title: string }[]>;
    onAddSubTask?: (title: string) => Promise<void>;
    /** Optional: open the SiYuan native document to edit the body */
    onOpenDoc?: () => void;
    onSave: (change: TaskEditorChange) => Promise<void>;
    onClose: () => void;
}

const PRIORITIES: Priority[] = ["high", "medium", "low", "none"];
const FALLBACK_DATE = new Date(2000, 0, 1);

const inputStyle: React.CSSProperties = {
    width: "100%", boxSizing: "border-box", minWidth: 0,
    border: `1px solid ${surface.cardBorder}`, background: surface.card, color: "inherit",
    padding: `${space.xs}px ${space.sm}px`, borderRadius: radius.md, fontSize: font.small,
    fontFamily: "inherit", lineHeight: leading.normal,
};

const quietButton: React.CSSProperties = {
    border: "none", background: "transparent", color: "inherit", cursor: "pointer",
    fontSize: font.small, padding: `${space.hair}px ${space.xs}px`, fontFamily: "inherit",
};

function stampDate(stamp: string | null | undefined): string {
    const v = (stamp ?? "").trim();
    if (v.length < 8) {
        return "";
    }
    return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
}

function stampTime(stamp: string | null | undefined): string {
    const v = (stamp ?? "").trim();
    return v.length >= 12 ? `${v.slice(8, 10)}:${v.slice(10, 12)}` : "";
}

function joinDayTime(dateStr: string, timeStr: string): string {
    const day = dateStr.replace(/\D/g, "");
    if (day.length !== 8) {
        return "";
    }
    const time = timeStr.replace(/\D/g, "");
    return time.length === 4 ? `${day}${time}` : day;
}

function fixDueAfterStart(start: string, due: string): string {
    if (!start || start.length < 12 || !due) {
        return due;
    }
    if (due.length < 12) {
        return start.slice(0, 8) >= due ? addMinutes(start, 30) : due;
    }
    return due <= start ? addMinutes(start, 30) : due;
}

function prettyStamp(value: string): string {
    if (value.length >= 12) {
        return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)} ${value.slice(8, 10)}:${value.slice(10, 12)}`;
    }
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="quipulo-editor-row" style={{
            display: "flex", alignItems: "flex-start", gap: space.md,
            paddingBottom: space.md, borderBottom: `1px solid ${surface.cardBorder}`,
        }}>
            <div className="quipulo-editor-row-label" style={{
                flex: "0 0 5.5em", paddingTop: space.xs, color: muted.color,
                fontSize: font.small, fontWeight: 500,
            }}>
                {label}
            </div>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: space.xs }}>
                {children}
            </div>
        </div>
    );
}

/** Lightweight modal shell shown while the editor's full attributes/location are loading. */
export function TaskEditorPlaceholder(): React.ReactElement {
    const { t } = useI18n();
    return createPortal(
        <div
            className="quipulo-dialog-backdrop"
            data-quipulo-task-dialog-placeholder="1"
            style={{
                position: "fixed", inset: 0, zIndex: 60, display: "flex",
                alignItems: "center", justifyContent: "center", padding: space.xl,
                background: "color-mix(in srgb, var(--b3-theme-on-background) 35%, transparent)",
            }}
        >
            <div className="quipulo-pop-in" style={{
                width: "min(560px, calc(100vw - 32px))", boxSizing: "border-box",
                background: surface.card, border: `1px solid ${surface.cardBorder}`,
                borderRadius: radius.xl, boxShadow: surface.popoverShadow,
                padding: space.xl, color: muted.color, fontSize: font.small,
            }}>
                {t("state.loading")}
            </div>
        </div>,
        document.body,
    );
}

export function TaskEditorDialog(p: TaskEditorDialogProps) {
    const i18n = useI18n();
    const { t } = i18n;
    const { lists, onLoadLists, initialFocus, loadChildTasks, onAddSubTask, loadDocuments } = p;
    const initialRef = useRef({
        attrs: { ...p.attrs },
        title: p.title,
        tags: [...p.tags],
        notebookId: p.location?.notebookId ?? "",
        parentDocId: p.location?.parentDocId ?? "",
    });
    const [draftAttrs, setDraftAttrs] = useState<Record<string, string>>(() => ({ ...p.attrs }));
    const [draftTitle, setDraftTitle] = useState(p.title);
    const [draftTags, setDraftTags] = useState<string[]>([...p.tags]);
    const [draftNotebook, setDraftNotebook] = useState(p.location?.notebookId ?? "");
    const [draftParentDoc, setDraftParentDoc] = useState(p.location?.parentDocId ?? "");
    const [loadedLists, setLoadedLists] = useState<string[]>(p.lists ?? []);
    const [tagDraft, setTagDraft] = useState("");
    const [remindDate, setRemindDate] = useState("");
    const [remindTime, setRemindTime] = useState("");
    const [remindError, setRemindError] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [discardConfirm, setDiscardConfirm] = useState(false);
    const [titleTouched, setTitleTouched] = useState(false);
    const [children, setChildren] = useState<{ id: string; title: string }[]>([]);
    const [subDraft, setSubDraft] = useState("");
    const [subError, setSubError] = useState("");
    const dialogRef = useRef<HTMLDivElement>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    const closeRef = useRef<() => void>(() => {});

    const applyPatch = (patch: Patch): void => {
        setDraftAttrs((prev) => {
            const next = { ...prev };
            for (const [key, value] of Object.entries(patch)) {
                if (value === "") {
                    delete next[key];
                } else {
                    next[key] = value;
                }
            }
            return next;
        });
    };

    useEffect(() => {
        if (lists || !onLoadLists) {
            return;
        }
        let alive = true;
        void onLoadLists().then((names) => {
            if (alive) {
                setLoadedLists(names);
            }
        }).catch(() => undefined);
        return () => { alive = false; };
    }, [lists, onLoadLists]);

    useEffect(() => {
        if (!loadChildTasks) {
            return;
        }
        let alive = true;
        void loadChildTasks().then((list) => {
            if (alive) {
                setChildren(list);
            }
        }).catch(() => undefined);
        return () => { alive = false; };
    }, [loadChildTasks]);

    const initial = initialRef.current;
    const attrsPatch: Record<string, string> = {};
    for (const key of new Set([...Object.keys(initial.attrs), ...Object.keys(draftAttrs)])) {
        const before = initial.attrs[key] ?? "";
        const after = draftAttrs[key] ?? "";
        if (before !== after) {
            attrsPatch[key] = after;
        }
    }
    const titleChanged = draftTitle.trim() !== initial.title;
    const tagsChanged = draftTags.join(",") !== initial.tags.join(",");
    const canMoveLocation = !!p.location?.movable && !!p.notebooks?.length;
    const locationChanged = canMoveLocation
        && draftNotebook !== ""
        && (draftNotebook !== initial.notebookId || draftParentDoc !== initial.parentDocId);
    const dirty = Object.keys(attrsPatch).length > 0 || titleChanged || tagsChanged || locationChanged;
    const canSave = dirty && !saving && draftTitle.trim() !== "";

    const requestClose = (): void => {
        if (saving) {
            return;
        }
        if (dirty) {
            setDiscardConfirm(true);
            return;
        }
        p.onClose();
    };
    const addSubTask = async (): Promise<void> => {
        const title = subDraft.trim();
        if (!title || !onAddSubTask) {
            return;
        }
        if (!parseQuickAdd(title, p.today).title.trim()) {
            setSubError(t("editor.titleRequired"));
            return;
        }
        setSubError("");
        try {
            await onAddSubTask(title);
            setSubDraft("");
            if (loadChildTasks) {
                setChildren(await loadChildTasks());
            }
        } catch (e) {
            setSubError((e as Error).message || t("error.writeFailed"));
        }
    };
    useEffect(() => {
        closeRef.current = requestClose;
    });

    useEffect(() => {
        const prevActive = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
        const prevOverflow = typeof document !== "undefined" ? document.body.style.overflow : "";
        if (typeof document !== "undefined") {
            document.body.style.overflow = "hidden";
        }
        const selectors: Record<TaskEditorFocus, string> = {
            title: "[data-quipulo-task-dialog-title]",
            due: "[data-quipulo-control='due-date']",
            priority: "[data-quipulo-task-dialog-pri]",
            list: "[data-quipulo-control='list']",
            repeat: "[data-quipulo-control='repeat']",
            remind: "[data-quipulo-control='remind-preset']",
            tags: "[data-quipulo-task-dialog-tag-input]",
            notebook: "[data-quipulo-control='notebook']",
        };
        const focusKey = initialFocus ?? "title";
        const timer = setTimeout(() => {
            const root = dialogRef.current;
            if (!root) {
                return;
            }
            const target = root.querySelector<HTMLElement>(selectors[focusKey])
                ?? root.querySelector<HTMLElement>("input, select, button");
            target?.focus({ preventScroll: true });
        }, 0);
        const onKey = (e: KeyboardEvent): void => {
            const popover = document.querySelector<HTMLElement>("[data-quipulo-popover]");
            if (e.key === "Escape") {
                if (popover) {
                    return; // inner picker owns Escape while open
                }
                e.preventDefault();
                closeRef.current();
                return;
            }
            if (e.key !== "Tab") {
                return;
            }
            const scope = popover ?? dialogRef.current;
            if (!scope) {
                return;
            }
            const list = [...scope.querySelectorAll<HTMLElement>(
                "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])",
            )];
            if (list.length === 0) {
                return;
            }
            const first = list[0];
            const last = list[list.length - 1];
            const active = document.activeElement;
            if (e.shiftKey && (active === first || !scope.contains(active))) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && (active === last || !scope.contains(active))) {
                e.preventDefault();
                first.focus();
            }
        };
        document.addEventListener("keydown", onKey);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("keydown", onKey);
            if (typeof document !== "undefined") {
                document.body.style.overflow = prevOverflow;
            }
            if (prevActive?.isConnected) {
                prevActive.focus({ preventScroll: true });
            }
        };
    }, [initialFocus]);

    const save = async (): Promise<void> => {
        if (saving) {
            return;
        }
        if (draftTitle.trim() === "") {
            setTitleTouched(true);
            setError(t("editor.titleRequired"));
            titleRef.current?.focus();
            return;
        }
        if (!dirty) {
            return;
        }
        const change: TaskEditorChange = {};
        if (titleChanged) {
            change.title = draftTitle.trim();
        }
        if (Object.keys(attrsPatch).length > 0) {
            change.attrsPatch = attrsPatch;
        }
        if (tagsChanged) {
            change.tags = draftTags;
        }
        if (locationChanged) {
            change.notebookId = draftNotebook;
            change.parentDocId = draftParentDoc || null;
        }
        const inverse: TaskEditorChange = {};
        if (change.attrsPatch) {
            inverse.attrsPatch = Object.fromEntries(
                Object.keys(change.attrsPatch).map(key => [key, initial.attrs[key] ?? ""]),
            );
        }
        if (change.title !== undefined) {
            inverse.title = initial.title;
        }
        if (change.tags) {
            inverse.tags = initial.tags;
        }
        if (change.notebookId !== undefined) {
            inverse.notebookId = initial.notebookId;
            inverse.parentDocId = initial.parentDocId || null;
        }
        setSaving(true);
        setError("");
        try {
            await p.onSave(change);
            showActionToast(t("toast.saved"), t("action.undo"), async () => {
                try {
                    await p.onSave(inverse);
                } catch (e2) {
                    showActionToast(t("error.actionPrefix", { detail: (e2 as Error).message || t("error.writeFailed") }));
                }
            });
            p.onClose();
        } catch (e) {
            setSaving(false);
            setError(t("error.actionPrefix", {
                detail: (e as Error).message || t("error.writeFailed"),
            }));
        }
    };

    const due = (draftAttrs[ATTR.due] ?? "").trim();
    const start = (draftAttrs[ATTR.start] ?? "").trim();
    const now = parseDate(p.today) ?? FALLBACK_DATE;
    const allDay = !due || isAllDay(due);
    const listNames = [...new Set((p.lists ?? loadedLists).filter(Boolean))];
    const stamps = (draftAttrs[ATTR.remind] ?? "").split(/\s+/).filter(Boolean);
    const repeatRule = (draftAttrs[ATTR.repeat] ?? "").trim();
    const repeatAnchor = parseDate(due || p.today) ?? now;
    const repeatOptions = PRESETS.map(preset => ({
        id: preset.id,
        label: t(preset.labelKey),
        rule: fromPreset(preset.id, repeatAnchor),
    }));
    const currentRepeat = repeatOptions.find(o => o.rule === repeatRule);
    const currentPri = draftAttrs[ATTR.pri] ?? "";

    const commitDue = (dateStr: string, timeStr: string): void => {
        const nextDue = joinDayTime(dateStr, timeStr);
        if (!nextDue) {
            applyPatch(patchRange(draftAttrs, "", ""));
            return;
        }
        const next = start ? fixDueAfterStart(start, nextDue) : nextDue;
        applyPatch(patchRange(draftAttrs, start, next));
    };
    const commitStart = (dateStr: string, timeStr: string): void => {
        const nextStart = joinDayTime(dateStr, timeStr);
        if (!nextStart) {
            applyPatch(patchRange(draftAttrs, "", due));
            return;
        }
        applyPatch(patchRange(draftAttrs, nextStart, fixDueAfterStart(nextStart, due)));
    };
    const quickDue = (kind: "today" | "tomorrow" | "dayAfter" | "nextWeek" | "clear"): void => {
        applyPatch(kind === "clear" ? patchRange(draftAttrs, "", "") : patchDue(draftAttrs, kind, now));
    };
    const addTag = (): void => {
        const incoming = tagDraft.split(/[\s,，]+/).map(x => x.replace(/^#/, "").trim()).filter(Boolean);
        if (!incoming.length) {
            return;
        }
        setDraftTags(prev => [...new Set([...prev, ...incoming])]);
        setTagDraft("");
    };
    const addRemind = (): void => {
        const day = remindDate.replace(/\D/g, "");
        const tm = remindTime.replace(/\D/g, "");
        const patch = day.length === 8 && tm.length === 4
            ? patchRemindAdd(draftAttrs, `${day}${tm}`)
            : null;
        if (!patch) {
            setRemindError(t("panel.badTime"));
            dialogRef.current?.querySelector<HTMLElement>("[data-quipulo-control='remind-date']")?.focus();
            return;
        }
        setRemindError("");
        setRemindDate("");
        setRemindTime("");
        applyPatch(patch);
    };

    if (typeof document === "undefined") {
        return null;
    }

    return createPortal(
        <div
            className="quipulo-dialog-backdrop"
            data-quipulo-task-dialog-backdrop="1"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                    requestClose();
                }
            }}
            style={{
                position: "fixed", inset: 0, zIndex: 60, display: "flex",
                alignItems: "center", justifyContent: "center", padding: space.xl,
                background: "color-mix(in srgb, var(--b3-theme-on-background) 35%, transparent)",
            }}
        >
            <div
                ref={dialogRef}
                className="quipulo-task-dialog quipulo-pop-in"
                data-quipulo-task-dialog="1"
                role="dialog"
                aria-modal="true"
                aria-label={t("editor.editButton")}
                style={{
                    width: "min(600px, calc(100vw - 32px))", maxHeight: "calc(100vh - 48px)",
                    display: "flex", flexDirection: "column", overflow: "hidden",
                    containerType: "inline-size",
                    background: surface.card, border: `1px solid ${surface.cardBorder}`,
                    borderRadius: radius.xl, boxShadow: surface.popoverShadow,
                    fontSize: font.small, color: "inherit",
                }}
            >
                <div style={{
                    display: "flex", gap: space.sm,
                    padding: `${space.lg}px ${space.xl}px ${space.sm}px`,
                    flexDirection: "column", alignItems: "stretch",
                }}>
                    <div style={{ display: "flex", alignItems: "center", gap: space.sm }}>
                        <input
                            ref={titleRef}
                            type="text"
                            data-quipulo-task-dialog-title="1"
                            aria-label={t("editor.titleAria")}
                            aria-invalid={draftTitle.trim() === ""}
                            aria-describedby={titleTouched && draftTitle.trim() === "" ? "quipulo-task-title-error" : undefined}
                            placeholder={t("editor.titlePlaceholder")}
                            value={draftTitle}
                            onChange={(e) => { setDraftTitle(e.target.value); if (e.target.value.trim() !== "") { setTitleTouched(false); } }}
                            onBlur={() => { if (draftTitle.trim() === "") { setTitleTouched(true); } }}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    void save();
                                }
                            }}
                            style={{
                                flex: 1, minWidth: 0, border: "none",
                                borderBottom: `1px solid ${surface.cardBorder}`,
                                background: "transparent", color: "inherit", fontFamily: "inherit",
                                fontSize: font.title, fontWeight: 600, padding: `${space.xs}px 0`,
                            }}
                        />
                        <button
                            type="button"
                            data-quipulo-task-dialog-close="1"
                            aria-label={t("docbar.closeEditor")}
                            onClick={requestClose}
                            style={{ ...quietButton, fontSize: font.title, color: muted.color, padding: space.xs }}
                        >
                            ×
                        </button>
                    </div>
                    {titleTouched && draftTitle.trim() === "" && (
                        <div id="quipulo-task-title-error" data-quipulo-task-dialog-title-error="1" role="alert" style={{
                            fontSize: font.micro, color: color.dangerText, marginTop: space.xs,
                        }}>
                            {t("editor.titleRequired")}
                        </div>
                    )}
                </div>

                <div style={{
                    flex: 1, minHeight: 0, overflowY: "auto",
                    padding: `${space.sm}px ${space.xl}px ${space.lg}px`,
                    display: "flex", flexDirection: "column", gap: space.lg,
                }}>
                    <FormRow label={t("panel.field.due")}>
                        <div style={{ display: "flex", alignItems: "center", gap: space.xs, flexWrap: "wrap" }}>
                            <button type="button" data-quipulo-task-dialog-quick="today" onClick={() => quickDue("today")} style={quietButton}>{t("row.dueToday")}</button>
                            <button type="button" data-quipulo-task-dialog-quick="tomorrow" onClick={() => quickDue("tomorrow")} style={quietButton}>{t("row.dueTomorrow")}</button>
                            <button type="button" data-quipulo-task-dialog-quick="nextWeek" onClick={() => quickDue("nextWeek")} style={quietButton}>{t("row.dueNextWeek")}</button>
                            <button type="button" data-quipulo-task-dialog-quick="clear" onClick={() => quickDue("clear")} style={{ ...quietButton, color: muted.color }}>{t("row.clearDue")}</button>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: space.xs }}>
                            <span style={{ flex: "0 0 2.4em", color: muted.color, fontSize: font.micro }}>{t("calendar.start")}</span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <DateField value={stampDate(start)} onChange={v => commitStart(v, stampTime(start))}
                                    today={p.today} testId="start-date" ariaLabel={t("calendar.startDateAria")} placeholder={t("editor.pickDate")} />
                            </div>
                            <TimeField value={stampTime(start)} onChange={v => commitStart(stampDate(start || due), v)}
                                disabled={!start && !due} testId="start-time" ariaLabel={t("calendar.startTimeAria")} />
                            {start && (
                                <button type="button" data-quipulo-task-dialog-start-clear="1" aria-label={t("panel.clear")}
                                    onClick={() => applyPatch(patchRange(draftAttrs, "", due))}
                                    style={{ ...quietButton, color: muted.color }}>
                                    ×
                                </button>
                            )}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: space.xs }}>
                            <span style={{ flex: "0 0 2.4em", color: muted.color, fontSize: font.micro }}>{t("editor.dueLabel")}</span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <DateField value={stampDate(due)} onChange={v => commitDue(v, stampTime(due))}
                                    today={p.today} testId="due-date" ariaLabel={t("panel.dueDateAria")} placeholder={t("editor.pickDate")} />
                            </div>
                            <TimeField value={stampTime(due)} onChange={v => commitDue(stampDate(due), v)}
                                disabled={!due} testId="due-time" ariaLabel={t("panel.dueTimeAria")} />
                        </div>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: space.xs, fontSize: font.small, opacity: due ? 1 : muted.normal }}>
                            <input
                                type="checkbox"
                                data-quipulo-task-dialog-allday="1"
                                checked={allDay}
                                disabled={!due}
                                onChange={e => applyPatch(patchAllDay(draftAttrs, e.target.checked))}
                            />
                            {t("calendar.allDay")}
                        </label>
                    </FormRow>

                    <FormRow label={t("panel.field.pri")}>
                        <div style={{ display: "flex", gap: space.xs, flexWrap: "wrap" }}>
                            {PRIORITIES.map((pri) => {
                                const active = pri === "none" ? currentPri === "" : currentPri === (pri === "high" ? "1" : pri === "medium" ? "2" : "3");
                                return (
                                    <button
                                        key={pri}
                                        type="button"
                                        data-quipulo-task-dialog-pri={pri}
                                        aria-pressed={active}
                                        onClick={() => applyPatch(patchPriority(pri))}
                                        style={{
                                            ...inputStyle, width: "auto", display: "inline-flex", alignItems: "center",
                                            gap: space.xs, cursor: "pointer",
                                            borderColor: active ? color.primaryStrong : surface.cardBorder,
                                            background: active ? priorityBg[pri] : surface.card,
                                            color: pri === "none" ? "inherit" : priorityText[pri],
                                            fontWeight: active ? 600 : 400,
                                        }}
                                    >
                                        <span style={{
                                            display: "inline-block", width: 6, height: 6, borderRadius: radius.xs,
                                            background: priorityColor[pri],
                                        }} />
                                        {t(priorityKey(pri))}
                                    </button>
                                );
                            })}
                        </div>
                    </FormRow>

                    <FormRow label={t("panel.field.list")}>
                        <Combobox
                            testId="list"
                            value={draftAttrs[ATTR.list] ?? ""}
                            ariaLabel={t("panel.field.list")}
                            placeholder={t("panel.listPlaceholder")}
                            allowCustom
                            options={[{ value: "", label: t("list.inbox") }, ...listNames.map(name => ({ value: name, label: name }))]}
                            onChange={v => applyPatch(patchList(v))}
                        />
                    </FormRow>

                    {p.location && p.notebooks && p.notebooks.length > 0 && (
                        <FormRow label={t("quickAdd.location")}>
                            {p.location.movable ? (
                                <TaskLocationFields
                                    notebooks={p.notebooks}
                                    notebookId={draftNotebook}
                                    parentDocId={draftParentDoc}
                                    loadDocuments={loadDocuments}
                                    testIdPrefix="editor"
                                    includeDefaultOption={false}
                                    triggerTestId="notebook"
                                    selectedNotebookLabel={notebookOptionLabel({ name: p.location.notebookName, icon: p.location.notebookIcon })}
                                    selectedParentLabel={p.location.parentDocTitle}
                                    excludeDocId={p.selfDocId}
                                    onChange={(patch) => {
                                        if (patch.notebookId !== undefined) {
                                            setDraftNotebook(patch.notebookId);
                                        }
                                        if (patch.parentDocId !== undefined) {
                                            setDraftParentDoc(patch.parentDocId);
                                        }
                                    }}
                                />
                            ) : (
                                <>
                                    <div data-quipulo-task-dialog-notebook-readonly="1" style={{ color: muted.color }}>
                                        {notebookOptionLabel({ name: p.location.notebookName, icon: p.location.notebookIcon })}
                                        {p.location.parentDocTitle ? ` · ${p.location.parentDocTitle}` : ""}
                                    </div>
                                    <div style={{ fontSize: font.micro, color: muted.color }}>
                                        {t("calendar.notebookInherited")}
                                    </div>
                                </>
                            )}
                        </FormRow>
                    )}

                    <FormRow label={t("panel.field.repeat")}>
                        <Combobox
                            testId="repeat"
                            value={repeatRule ? (currentRepeat?.id ?? "__custom") : ""}
                            ariaLabel={t("panel.field.repeat")}
                            placeholder={t("repeat.none")}
                            searchable={false}
                            options={[
                                { value: "", label: t("repeat.none") },
                                ...(repeatRule && !currentRepeat ? [{ value: "__custom", label: t("calendar.customRule") }] : []),
                                ...repeatOptions.map(o => ({ value: o.id, label: o.label })),
                            ]}
                            onChange={(v) => {
                                if (v === "__custom") return;
                                if (!v) applyPatch(patchRepeatClear());
                                else {
                                    const hit = repeatOptions.find(o => o.id === (v as PresetId));
                                    if (hit) applyPatch(patchRepeatPreset(draftAttrs, hit.id, repeatAnchor));
                                }
                            }}
                        />
                    </FormRow>

                    <FormRow label={t("panel.field.tags")}>
                        {draftTags.length > 0 && (
                            <div style={{ display: "flex", flexWrap: "wrap", gap: space.xs }}>
                                {draftTags.map(tag => (
                                    <span key={tag} data-quipulo-task-dialog-tag-item={tag} style={{
                                        display: "inline-flex", alignItems: "center", gap: space.hair,
                                        background: surface.chipNeutralBg, borderRadius: radius.pill,
                                        padding: `${space.hair}px ${space.sm}px`, fontSize: font.micro,
                                    }}>
                                        #{tag}
                                        <button
                                            type="button"
                                            data-quipulo-task-dialog-tag-remove={tag}
                                            aria-label={`× #${tag}`}
                                            onClick={() => setDraftTags(prev => prev.filter(x => x !== tag))}
                                            style={{ ...quietButton, padding: 0, fontSize: font.micro, color: muted.color }}
                                        >
                                            ×
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                        <div style={{ display: "flex", gap: space.xs, alignItems: "center" }}>
                            <input
                                type="text"
                                data-quipulo-task-dialog-tag-input="1"
                                className="b3-text-field"
                                aria-label={t("panel.field.tags")}
                                placeholder={t("panel.tagPlaceholder")}
                                value={tagDraft}
                                onChange={e => setTagDraft(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.preventDefault();
                                        addTag();
                                    }
                                }}
                                style={{ ...inputStyle, flex: 1 }}
                            />
                            <button type="button" data-quipulo-task-dialog-tag-add="1" onClick={addTag} style={{
                                ...quietButton, border: `1px solid ${surface.cardBorder}`, borderRadius: radius.md,
                                padding: `${space.xs}px ${space.sm}px`,
                            }}>
                                {t("panel.add")}
                            </button>
                        </div>
                    </FormRow>

                    <FormRow label={t("panel.field.remind")}>
                        {!due && (
                            <div data-quipulo-task-dialog-remind-hint="1" style={{ fontSize: font.micro, color: muted.color }}>
                                {t("panel.remindNeedsDue")}
                            </div>
                        )}
                        {stamps.length > 0 && (
                            <div style={{ display: "flex", flexWrap: "wrap", gap: space.xs }}>
                                {stamps.map(stamp => (
                                    <span key={stamp} data-quipulo-task-dialog-remind-item={stamp} style={{
                                        display: "inline-flex", alignItems: "center", gap: space.hair,
                                        background: surface.chipNeutralBg, borderRadius: radius.pill,
                                        padding: `${space.hair}px ${space.sm}px`, fontSize: font.micro,
                                    }}>
                                        {prettyStamp(stamp)}
                                        <button
                                            type="button"
                                            data-quipulo-task-dialog-remind-remove={stamp}
                                            aria-label={`× ${prettyStamp(stamp)}`}
                                            onClick={() => applyPatch(patchRemindRemove(draftAttrs, stamp))}
                                            style={{ ...quietButton, padding: 0, fontSize: font.micro, color: muted.color }}
                                        >
                                            ×
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                        {due && (
                            <div style={{ display: "flex", gap: space.xs, alignItems: "center" }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <Combobox
                                        testId="remind-preset"
                                        value=""
                                        ariaLabel={t("panel.remindPresetAria")}
                                        placeholder={t("panel.remindSelect")}
                                        searchable={false}
                                        options={[{ value: "", label: t("panel.remindSelect") }, ...REMIND_PRESETS.map(preset => ({ value: preset.id, label: t(preset.labelKey) }))]}
                                        onChange={(v) => { if (!v) return; const patch = patchRemindPreset(draftAttrs, v); if (patch) applyPatch(patch); }}
                                    />
                                </div>
                                {stamps.length > 0 && (
                                    <button
                                        type="button"
                                        data-quipulo-task-dialog-remind-clear="1"
                                        onClick={() => applyPatch(patchRemindClear())}
                                        style={{ ...quietButton, color: muted.color }}
                                    >
                                        {t("panel.clearAll")}
                                    </button>
                                )}
                            </div>
                        )}
                        {!due && stamps.length > 0 && (
                            <div>
                                <button
                                    type="button"
                                    data-quipulo-task-dialog-remind-clear="1"
                                    onClick={() => applyPatch(patchRemindClear())}
                                    style={{ ...quietButton, color: muted.color }}
                                >
                                    {t("panel.clearAll")}
                                </button>
                            </div>
                        )}
                        <div style={{ display: "flex", gap: space.xs, alignItems: "center" }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <DateField value={remindDate} onChange={setRemindDate} today={p.today}
                                    testId="remind-date" ariaLabel={t("panel.remindTimeAria")} placeholder={t("editor.pickDate")} />
                            </div>
                            <TimeField value={remindTime} onChange={setRemindTime} testId="remind-time"
                                ariaLabel={t("panel.remindTimeAria")} />
                            <button type="button" data-quipulo-task-dialog-remind-add="1" onClick={addRemind} style={{
                                ...quietButton, border: `1px solid ${surface.cardBorder}`, borderRadius: radius.md,
                                padding: `${space.xs}px ${space.sm}px`,
                            }}>
                                {t("panel.add")}
                            </button>
                        </div>
                        {remindError && <div style={{ fontSize: font.micro, color: color.dangerText }}>{remindError}</div>}
                    </FormRow>

                    {(loadChildTasks || onAddSubTask) && (
                        <FormRow label={t("panel.subtasks")}>
                            {children.length > 0 && (
                                <div style={{ display: "flex", flexDirection: "column", gap: space.hair }}>
                                    {children.map(child => (
                                        <div key={child.id} data-quipulo-task-dialog-child={child.id} style={{ fontSize: font.small }}>
                                            · {child.title}
                                        </div>
                                    ))}
                                </div>
                            )}
                            {onAddSubTask && (
                                <div style={{ display: "flex", gap: space.xs, alignItems: "center" }}>
                                    <input
                                        type="text"
                                        data-quipulo-task-dialog-subtask-input="1"
                                        className="b3-text-field"
                                        aria-label={t("panel.subtasks")}
                                        placeholder={t("panel.subtaskPlaceholder")}
                                        value={subDraft}
                                        onChange={e => setSubDraft(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                                e.preventDefault();
                                                void addSubTask();
                                            }
                                        }}
                                        style={{ ...inputStyle, flex: 1 }}
                                    />
                                    <button type="button" data-quipulo-task-dialog-subtask-add="1" onClick={() => { void addSubTask(); }} style={{
                                        ...quietButton, border: `1px solid ${surface.cardBorder}`, borderRadius: radius.md,
                                        padding: `${space.xs}px ${space.sm}px`,
                                    }}>
                                        {t("panel.add")}
                                    </button>
                                </div>
                            )}
                            {subError && <div role="alert" style={{ fontSize: font.micro, color: color.dangerText }}>{subError}</div>}
                        </FormRow>
                    )}

                    <div style={{ display: "flex", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
                        <span style={{ fontSize: font.micro, color: muted.color, lineHeight: leading.relaxed }}>
                            {t("editor.bodyHint")}
                        </span>
                        {p.onOpenDoc && (
                            <button
                                type="button"
                                data-quipulo-task-dialog-open-doc="1"
                                onClick={() => { p.onClose(); p.onOpenDoc?.(); }}
                                style={{
                                    ...quietButton, border: `1px solid ${surface.cardBorder}`, borderRadius: radius.md,
                                    padding: `${space.hair}px ${space.sm}px`, fontSize: font.micro,
                                }}
                            >
                                {t("peek.openDoc")}
                            </button>
                        )}
                    </div>
                </div>

                {discardConfirm && (
                    <div
                        data-quipulo-task-dialog-discard="1"
                        role="alertdialog"
                        aria-label={t("editor.discardConfirm")}
                        style={{
                            display: "flex", alignItems: "center", gap: space.sm, flexWrap: "wrap",
                            padding: `${space.sm}px ${space.xl}px`, borderTop: `1px solid ${surface.cardBorder}`,
                            background: surface.chipNeutralBg, fontSize: font.small,
                        }}
                    >
                        <span style={{ flex: 1, minWidth: 140 }}>{t("editor.discardConfirm")}</span>
                        <button
                            type="button"
                            data-quipulo-task-dialog-keep="1"
                            autoFocus
                            onClick={() => setDiscardConfirm(false)}
                            style={{
                                ...quietButton, border: `1px solid ${surface.cardBorder}`, borderRadius: radius.md,
                                padding: `${space.hair}px ${space.sm}px`,
                            }}
                        >
                            {t("editor.keepEditing")}
                        </button>
                        <button
                            type="button"
                            data-quipulo-task-dialog-discard-confirm="1"
                            onClick={() => { setDiscardConfirm(false); p.onClose(); }}
                            style={{
                                ...quietButton, borderRadius: radius.md,
                                padding: `${space.hair}px ${space.sm}px`, color: color.dangerText, fontWeight: 600,
                            }}
                        >
                            {t("editor.discardChanges")}
                        </button>
                    </div>
                )}

                <div style={{
                    display: "flex", alignItems: "center", gap: space.sm,
                    padding: `${space.md}px ${space.xl}px`, borderTop: `1px solid ${surface.cardBorder}`,
                }}>
                    {error && (
                        <span data-quipulo-task-dialog-error="1" role="alert" style={{
                            flex: 1, minWidth: 0, fontSize: font.small, color: color.dangerText,
                        }}>
                            {error}
                        </span>
                    )}
                    <span style={{ flex: 1 }} />
                    <button
                        type="button"
                        data-quipulo-task-dialog-cancel="1"
                        onClick={requestClose}
                        disabled={saving}
                        style={{
                            ...quietButton, border: `1px solid ${surface.cardBorder}`, borderRadius: radius.md,
                            padding: `${space.xs}px ${space.lg}px`,
                        }}
                    >
                        {t("action.cancel")}
                    </button>
                    <button
                        type="button"
                        data-quipulo-task-dialog-save="1"
                        disabled={!canSave}
                        onClick={() => { void save(); }}
                        style={{
                            border: "none", borderRadius: radius.md, padding: `${space.xs}px ${space.lg}px`,
                            background: canSave ? color.primaryStrong : surface.chipNeutralBg,
                            color: canSave ? color.onPrimary : "inherit",
                            opacity: canSave ? 1 : muted.normal,
                            cursor: canSave ? "pointer" : "default",
                            fontFamily: "inherit", fontSize: font.small, fontWeight: 600,
                        }}
                    >
                        {t("action.save")}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}
