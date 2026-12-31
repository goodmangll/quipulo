/**
 * Unified task creation dialog — one component and one draft controller for every creation entry
 * (list quick-add trigger and calendar quick-create). Only the anchor position and initial dates differ.
 *
 * Like Google Calendar's quick create: title at the top (keeps one-line quick-add syntax),
 * start/end date and time fields below, then priority/list, location (notebook + parent document),
 * an expandable "More" for repeat/tags, and a footer with the range summary + Cancel/Save.
 * Enter in the title saves, Esc cancels, Tab is trapped, clicking outside cancels.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { Priority } from "@quipulo/core/model/priority";
import type { QuickAdd } from "@quipulo/core/model/quickAdd";
import type { PresetId } from "@quipulo/core/model/repeat";
import type { TaskDocOption, TaskLocationTarget, TaskNotebook } from "./host";
import { parseDate } from "@quipulo/core/model/date";
import { newTaskFrom } from "@quipulo/core/model/newTask";
import { priorityKey } from "@quipulo/core/model/priority";
import { parseQuickAdd } from "@quipulo/core/model/quickAdd";
import { fromPreset, PRESETS } from "@quipulo/core/model/repeat";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import { placeMenu } from "../panel/popover";
import { color, font, leading, muted, radius, space, surface } from "../theme/tokens";
import { Combobox, DateField, TimeField } from "./FormControls";
import { addMinutes } from "./model";
import { dueSummary, previewLine, repeatWord } from "./quickPreview";
import { TaskLocationFields } from "./TaskLocationFields";

export interface CreateAnchor {
    x: number;
    y: number;
    w?: number;
    h?: number;
}

export interface CreateFields {
    /** Start `yyyyMMdd[HHmm]`; empty string = no start */
    start: string;
    /** Due `yyyyMMdd[HHmm]`; empty string = no due */
    due: string;
    priority: Priority;
    list: string;
    repeat: string;
    tags: string[];
    /** Target notebook id; empty string = default notebook */
    notebook?: string;
    /** Parent document id inside the target notebook; empty string = notebook root */
    parentDocId?: string;
}

export interface UseTaskCreateDraftOptions {
    today: string;
    /** Default start stamp for this entry (empty for list creation; click/drag time on the calendar) */
    defaultStart: string;
    /** Default due stamp for this entry (list default date, or calendar target end) */
    defaultDue: string;
    defaultLocation?: TaskLocationTarget | null;
}

export interface TaskCreateDraft {
    title: string;
    setTitle: (v: string) => void;
    /** Parsed quick-add result for the current title (used by the calendar draft preview) */
    parsed: QuickAdd;
    fields: CreateFields;
    /** One-line "what was recognized" preview under the title input */
    hint: string;
    patchFields: (patch: Partial<CreateFields>) => void;
    reset: () => void;
    /** Build the complete NewTask; null when the title is empty */
    buildInput: () => NewTask | null;
}

/**
 * Draft state shared by the list and calendar creation entries.
 * Kept outside the dialog so the calendar can still draw its drag/time-grid preview block.
 */
export function useTaskCreateDraft(opts: UseTaskCreateDraftOptions): TaskCreateDraft {
    const i18n = useI18n();
    const { today, defaultStart, defaultDue, defaultLocation } = opts;
    const [title, setTitle] = useState("");
    const [patch, setPatch] = useState<Partial<CreateFields>>({});
    const parsed: QuickAdd = useMemo(() => parseQuickAdd(title, today), [title, today]);

    const parsedStart = parsed.due ? parsed.due : defaultStart;
    const parsedEnd = parsed.due
        ? (parsed.due.length >= 12 ? addMinutes(parsed.due, 30) : parsed.due)
        : defaultDue;
    const fields: CreateFields = {
        start: patch.start !== undefined ? patch.start : parsedStart,
        due: patch.due !== undefined ? patch.due : parsedEnd,
        priority: patch.priority ?? parsed.priority ?? "none",
        list: patch.list !== undefined ? patch.list : parsed.list ?? "",
        repeat: patch.repeat !== undefined ? patch.repeat : parsed.repeat ?? "",
        tags: patch.tags ?? parsed.tags ?? [],
        notebook: patch.notebook !== undefined ? patch.notebook : (defaultLocation?.notebookId ?? ""),
        parentDocId: patch.parentDocId !== undefined ? patch.parentDocId : (defaultLocation?.parentDocId ?? ""),
    };
    const hint = title.trim()
        ? previewLine({
                title: parsed.title,
                due: fields.start || fields.due || undefined,
                priority: fields.priority,
                list: fields.list || undefined,
                repeat: fields.repeat || undefined,
                tags: fields.tags.length ? fields.tags : undefined,
            }, today, defaultDue || null, i18n)
        : "";

    const patchFields = useCallback((next: Partial<CreateFields>): void => {
        setPatch(prev => ({ ...prev, ...next }));
    }, []);
    const reset = useCallback((): void => {
        setTitle("");
        setPatch({});
    }, []);
    const buildInput = (): NewTask | null => {
        if (!parsed.title.trim()) {
            return null;
        }
        const base = newTaskFrom({
            ...parsed,
            due: fields.due || undefined,
            priority: fields.priority,
            list: fields.list || undefined,
            repeat: fields.repeat || undefined,
            tags: fields.tags.length ? fields.tags : undefined,
        }, null);
        const defaultNotebook = defaultLocation?.notebookId ?? "";
        const defaultParent = defaultLocation?.parentDocId ?? "";
        const locationChanged = (fields.notebook ?? "") !== defaultNotebook
            || (fields.parentDocId ?? "") !== defaultParent;
        return {
            ...base,
            start: fields.start || null,
            due: fields.due || null,
            ...(locationChanged
                ? { notebook: fields.notebook || undefined, parentDocId: fields.parentDocId || null }
                : {}),
        };
    };

    return { title, setTitle, parsed, fields, hint, patchFields, reset, buildInput };
}

export interface TaskCreateDialogProps {
    today: string;
    /** Viewport anchor: element rect for the list trigger, click point for the calendar */
    anchor: CreateAnchor;
    /** Day used for fallback labels and `data-quipulo-new-day` (calendar target day) */
    defaultDay: string;
    title: string;
    onTitleChange: (v: string) => void;
    fields: CreateFields;
    hint: string;
    onPatchFields: (patch: Partial<CreateFields>) => void;
    lists: string[];
    notebooks?: TaskNotebook[];
    documents?: (notebookId: string) => Promise<TaskDocOption[]>;
    /** Resolved default location, used to mark the selection as Default while unchanged */
    defaultLocation?: TaskLocationTarget | null;
    onSubmit: () => void;
    onCancel: () => void;
}

function splitDue(due: string): { date: string; time: string } {
    if (!due) {
        return { date: "", time: "" };
    }
    const day = due.slice(0, 8);
    return {
        date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`,
        time: due.length >= 12 ? `${due.slice(8, 10)}:${due.slice(10, 12)}` : "",
    };
}

const controlStyle: React.CSSProperties = {
    boxSizing: "border-box", border: `1px solid ${surface.cardBorder}`,
    background: surface.card, color: "inherit", borderRadius: radius.md,
    fontSize: font.small, padding: `${space.xs}px ${space.sm}px`, minWidth: 0,
};

export function TaskCreateDialog(p: TaskCreateDialogProps) {
    const i18n = useI18n();
    const { t } = i18n;
    const rootRef = useRef<HTMLDivElement>(null);
    const cancel = p.onCancel;
    const [more, setMore] = useState(false);
    const [tagsDraft, setTagsDraft] = useState("");

    useEffect(() => {
        const onDown = (e: MouseEvent): void => {
            const target = e.target as Element | null;
            if (rootRef.current?.contains(target) || target?.closest?.("[data-quipulo-popover]")) {
                return;
            }
            cancel();
        };
        document.addEventListener("mousedown", onDown);
        return () => { document.removeEventListener("mousedown", onDown); };
    }, [cancel]);

    const vw = typeof window === "undefined" ? 1200 : (window.innerWidth || 1200);
    const vh = typeof window === "undefined" ? 800 : (window.innerHeight || 800);
    const place = placeMenu({
        trigger: { x: p.anchor.x, y: p.anchor.y, w: p.anchor.w ?? 0, h: p.anchor.h ?? 0 },
        menu: { w: 420, h: more ? 500 : 420 },
        viewport: { w: vw, h: vh },
        gap: space.xs,
        margin: space.sm,
    });

    const rawStartDay = p.fields.start.slice(0, 8);
    const rawEndDay = p.fields.due.slice(0, 8);
    const start = splitDue(p.fields.start);
    const end = splitDue(p.fields.due);
    const anchor = parseDate(p.fields.due || p.defaultDay) ?? parseDate(p.today) ?? new Date(2000, 0, 1);
    const repeatOptions = PRESETS.map(preset => ({
        id: preset.id, label: t(preset.labelKey), rule: fromPreset(preset.id, anchor),
    }));
    const currentRepeat = repeatOptions.find(o => o.rule === p.fields.repeat);

    const startStamp = (day: string, time: string): string =>
        time ? `${day}${time.replace(":", "")}` : day;
    const ensureEndAfterStart = (patch: Partial<CreateFields>, nextStart: string): Partial<CreateFields> => {
        const existDue = patch.due !== undefined ? patch.due : p.fields.due;
        if (nextStart.length >= 12 && existDue) {
            if (existDue.length < 12) {
                if (nextStart.slice(0, 8) >= existDue) {
                    return { ...patch, due: addMinutes(nextStart, 30) };
                }
            } else if (existDue <= nextStart) {
                return { ...patch, due: addMinutes(nextStart, 30) };
            }
        }
        return patch;
    };

    const commitStartDate = (v: string): void => {
        const day = v.replace(/-/g, "");
        const next = day ? startStamp(day, start.time) : "";
        p.onPatchFields(ensureEndAfterStart({ start: next }, next));
    };
    const commitStartTime = (v: string): void => {
        const day = rawStartDay || p.defaultDay;
        const next = v ? startStamp(day, v) : (rawStartDay ? startStamp(rawStartDay, "") : "");
        p.onPatchFields(ensureEndAfterStart({ start: next }, next));
    };
    const commitEndDate = (v: string): void => {
        const day = v.replace(/-/g, "");
        p.onPatchFields({ due: day ? startStamp(day, end.time) : "" });
    };
    const commitEndTime = (v: string): void => {
        const day = rawEndDay || p.defaultDay;
        p.onPatchFields({ due: v ? startStamp(day, v) : (rawEndDay ? startStamp(rawEndDay, "") : "") });
    };

    const parseTags = (text: string): string[] => [...new Set(
        text.split(/[\s,，]+/).map(x => x.replace(/^#/, "").trim()).filter(Boolean),
    )];

    const rangeLabel = (): string => {
        const s = p.fields.start ? dueSummary(p.fields.start, p.today, i18n) : "";
        const e = p.fields.due ? dueSummary(p.fields.due, p.today, i18n) : "";
        if (s && e) {
            if ((p.fields.start || "").slice(0, 8) === (p.fields.due || "").slice(0, 8)
                && p.fields.start.length >= 12 && p.fields.due.length >= 12) {
                return `${s} – ${p.fields.due.slice(8, 10)}:${p.fields.due.slice(10, 12)}`;
            }
            return `${s} → ${e}`;
        }
        return s || e;
    };

    const button: React.CSSProperties = {
        border: "none", background: "transparent", cursor: "pointer",
        fontSize: font.small, padding: `${space.hair}px ${space.sm}px`, borderRadius: radius.md,
    };
    const rowLabel: React.CSSProperties = {
        fontSize: font.micro, color: muted.color, textAlign: "right", flex: "0 0 auto",
    };

    return createPortal(
        <div
            ref={rootRef}
            className="quipulo-quick-create quipulo-pop-in"
            data-quipulo-quick-create="1"
            role="dialog"
            aria-label={t("quickAdd.aria.newTask")}
            onKeyDown={(e) => {
                const popover = document.querySelector<HTMLElement>("[data-quipulo-popover]");
                if (e.key === "Escape") {
                    if (popover) {
                        return; // inner picker owns Escape while open
                    }
                    e.preventDefault();
                    p.onCancel();
                    return;
                }
                if (e.key === "Tab") {
                    const scope = popover ?? rootRef.current;
                    if (!scope) {
                        return;
                    }
                    const focusables = [...scope.querySelectorAll<HTMLElement>(
                        "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex=\"-1\"])",
                    )];
                    if (focusables.length === 0) {
                        return;
                    }
                    const first = focusables[0];
                    const last = focusables[focusables.length - 1];
                    const active = document.activeElement;
                    if (e.shiftKey && (active === first || !scope.contains(active))) {
                        e.preventDefault();
                        last.focus();
                    } else if (!e.shiftKey && (active === last || !scope.contains(active))) {
                        e.preventDefault();
                        first.focus();
                    }
                }
            }}
            style={{
                position: "fixed", left: place.left, top: place.top, width: place.width, zIndex: 40,
                boxSizing: "border-box", padding: space.md,
                background: surface.card, border: `1px solid ${surface.cardBorder}`,
                borderRadius: radius.xl, boxShadow: surface.popoverShadow,
                fontSize: font.small,
            }}
        >
            <div style={{ fontSize: font.micro, color: muted.color, marginBottom: space.xs }}>
                {t("quickAdd.aria.newTask")}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: space.xs }}>
                <input
                    autoFocus
                    data-quipulo-new-day={p.defaultDay}
                    data-quipulo-new-title="1"
                    className="b3-text-field"
                    aria-label={t("calendar.quick.titleAria")}
                    placeholder={t("quickAdd.placeholder")}
                    value={p.title}
                    onChange={e => p.onTitleChange(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") {
                            e.preventDefault();
                            p.onSubmit();
                        } else if (e.key === "Escape") {
                            e.preventDefault();
                            p.onCancel();
                        }
                    }}
                    style={{ width: "100%", boxSizing: "border-box", fontSize: font.base }}
                />
                {p.hint && (
                    <div
                        data-quipulo-new-preview="1"
                        style={{ fontSize: font.micro, color: muted.color, lineHeight: leading.tight }}
                    >
                        {p.hint}
                    </div>
                )}
            </div>

            {/* Start / end: date + optional time (empty time = all-day) */}
            <div style={{ display: "flex", flexDirection: "column", gap: space.xs, marginTop: space.sm }}>
                <div style={{ display: "grid", gridTemplateColumns: "32px 1fr 96px", gap: space.xs, alignItems: "center" }}>
                    <span style={rowLabel}>{t("calendar.start")}</span>
                    <DateField value={start.date} onChange={commitStartDate} today={p.today}
                        testId="new-start-date" ariaLabel={t("calendar.startDateAria")} placeholder={t("editor.pickDate")} />
                    <TimeField value={start.time} onChange={commitStartTime}
                        testId="new-start-time" ariaLabel={t("calendar.startTimeAria")} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "32px 1fr 96px", gap: space.xs, alignItems: "center" }}>
                    <span style={rowLabel}>{t("calendar.end")}</span>
                    <DateField value={end.date} onChange={commitEndDate} today={p.today}
                        testId="new-end-date" ariaLabel={t("calendar.endDateAria")} placeholder={t("editor.pickDate")} />
                    <TimeField value={end.time} onChange={commitEndTime}
                        testId="new-end-time" ariaLabel={t("calendar.endTimeAria")} />
                </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: space.xs, marginTop: space.xs }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <Combobox
                        testId="new-priority"
                        value={p.fields.priority}
                        ariaLabel={t("calendar.priorityAria")}
                        placeholder={t("panel.field.pri")}
                        searchable={false}
                        options={(["none", "high", "medium", "low"] as Priority[]).map(pri => ({
                            value: pri, label: t("calendar.priorityOption", { value: t(priorityKey(pri)) }),
                        }))}
                        onChange={v => p.onPatchFields({ priority: v as Priority })}
                    />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <Combobox
                        testId="new-list"
                        value={p.fields.list}
                        ariaLabel={t("calendar.listAria")}
                        placeholder={t("list.inbox")}
                        allowCustom
                        options={[{ value: "", label: t("list.inbox") }, ...p.lists.filter(Boolean).map(name => ({ value: name, label: name }))]}
                        onChange={v => p.onPatchFields({ list: v })}
                    />
                </div>
                <button
                    type="button"
                    data-quipulo-new-more="1"
                    aria-expanded={more}
                    onClick={() => {
                        if (!more) {
                            setTagsDraft(p.fields.tags.join(" "));
                        }
                        setMore(v => !v);
                    }}
                    style={{ ...button, color: color.primaryText, flex: "0 0 auto", padding: `${space.xs}px ${space.sm}px` }}
                >
                    {more ? t("calendar.less") : t("calendar.more")}
                </button>
            </div>

            {p.notebooks && p.notebooks.length > 0 && (
                <div
                    data-quipulo-new-location="1"
                    style={{ display: "flex", flexDirection: "column", gap: space.xs, marginTop: space.xs }}
                >
                    <span style={{ fontSize: font.micro, color: muted.color }}>{t("quickAdd.location")}</span>
                    <TaskLocationFields
                        notebooks={p.notebooks}
                        notebookId={p.fields.notebook ?? ""}
                        parentDocId={p.fields.parentDocId ?? ""}
                        loadDocuments={p.documents}
                        testIdPrefix="new"
                        defaultNotebookId={p.defaultLocation?.notebookId ?? ""}
                        defaultParentDocId={p.defaultLocation?.parentDocId ?? ""}
                        showDefaultBadge={!!p.defaultLocation}
                        onChange={(patch) => {
                            const out: Partial<CreateFields> = {};
                            if (patch.notebookId !== undefined) out.notebook = patch.notebookId;
                            if (patch.parentDocId !== undefined) out.parentDocId = patch.parentDocId;
                            p.onPatchFields(out);
                        }}
                    />
                </div>
            )}

            {more && (
                <div data-quipulo-new-more-fields="1" style={{ marginTop: space.xs, display: "flex", flexDirection: "column", gap: space.xs }}>
                    <Combobox
                        testId="new-repeat"
                        value={p.fields.repeat ? (currentRepeat?.id ?? "__custom") : ""}
                        ariaLabel={t("calendar.repeatAria")}
                        placeholder={t("repeat.none")}
                        searchable={false}
                        options={[
                            { value: "", label: t("repeat.none") },
                            ...(p.fields.repeat && !currentRepeat
                                ? [{ value: "__custom", label: t("calendar.customRepeat", { rule: repeatWord(p.fields.repeat, i18n) }) }]
                                : []),
                            ...repeatOptions.map(o => ({ value: o.id, label: o.label })),
                        ]}
                        onChange={(v) => {
                            if (v === "__custom") return;
                            if (!v) { p.onPatchFields({ repeat: "" }); return; }
                            const hit = repeatOptions.find(o => o.id === (v as PresetId));
                            if (hit) p.onPatchFields({ repeat: hit.rule });
                        }}
                    />
                    <input
                        data-quipulo-new-tags="1"
                        className="b3-text-field"
                        aria-label={t("calendar.tagsAria")}
                        placeholder={t("calendar.tagsPlaceholder")}
                        value={tagsDraft}
                        onChange={(e) => {
                            setTagsDraft(e.target.value);
                            p.onPatchFields({ tags: parseTags(e.target.value) });
                        }}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                p.onPatchFields({ tags: parseTags(tagsDraft) });
                            }
                        }}
                        style={controlStyle}
                    />
                </div>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: space.sm, marginTop: space.sm }}>
                <span data-quipulo-new-when="1" style={{ flex: 1, minWidth: 0, fontSize: font.micro, color: muted.color }}>
                    {rangeLabel()}
                </span>
                <button type="button" data-quipulo-new-cancel="1" style={button} onClick={p.onCancel}>
                    {t("action.cancel")}
                </button>
                <button
                    type="button"
                    data-quipulo-new-save="1"
                    onClick={p.onSubmit}
                    style={{
                        border: "none", cursor: "pointer", fontSize: font.small,
                        padding: `${space.xs}px ${space.lg}px`, borderRadius: radius.lg,
                        background: color.primaryStrong, color: color.onPrimary, fontWeight: 600,
                    }}
                >
                    {t("action.save")}
                </button>
            </div>
        </div>,
        document.body,
    );
}
