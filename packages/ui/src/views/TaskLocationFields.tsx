/**
 * Single location summary + search-first picker shared by task creation and editing.
 *
 * Values come prefilled from the resolved location (default on create, current on edit);
 * callers decide whether a selection counts as a change. The trigger collapses the notebook
 * and optional parent document into one summary; the picker exposes the notebook switch as
 * a deliberate second step and filters documents by title or path.
 */

import type { CSSProperties } from "react";
import type { TaskDocOption, TaskNotebook } from "./host";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import { placeMenu } from "../panel/popover";
import { color, font, leading, muted, radius, space, surface } from "../theme/tokens";
import { notebookOptionLabel } from "./notebookDisplay";

export interface TaskLocationFieldsProps {
    notebooks: TaskNotebook[];
    notebookId: string;
    parentDocId: string;
    loadDocuments?: (notebookId: string) => Promise<TaskDocOption[]>;
    onChange: (patch: { notebookId?: string; parentDocId?: string }) => void;
    /** Prefix for data hooks: `${prefix}-location` trigger, `${prefix}-location-search` search */
    testIdPrefix?: string;
    /** Explicit trigger control test id (defaults to `${prefix}-location`) */
    triggerTestId?: string;
    /** Include the empty "default notebook" option (creation entries) */
    includeDefaultOption?: boolean;
    /** Display label for a notebook id missing from `notebooks` (edit dialog) */
    selectedNotebookLabel?: string;
    /** Display label for a parent id while docs load or when missing (edit dialog) */
    selectedParentLabel?: string;
    /** Show the "Default" badge while the selection still matches the creation default */
    showDefaultBadge?: boolean;
    defaultNotebookId?: string;
    defaultParentDocId?: string;
    /** Document id that cannot be its own parent (the task being edited) */
    excludeDocId?: string;
}

interface DocState {
    notebookId: string;
    docs: TaskDocOption[];
    status: "ready" | "error";
}

interface PickerRow {
    type: "root" | "doc";
    value: string;
    doc?: TaskDocOption;
}

interface PickerPosition {
    left: number;
    top: number;
    width: number;
}

const MAX_VISIBLE_DOCS = 50;

const controlStyle: CSSProperties = {
    width: "100%", minWidth: 0, boxSizing: "border-box", display: "flex", alignItems: "center",
    textAlign: "left", border: `1px solid ${surface.cardBorder}`, background: surface.card,
    color: "inherit", padding: `${space.xs}px ${space.sm}px`, borderRadius: radius.md,
    fontSize: font.small, fontFamily: "inherit", lineHeight: leading.normal, cursor: "pointer",
};

const popStyle: CSSProperties = {
    position: "fixed", zIndex: 70, boxSizing: "border-box", padding: space.sm,
    background: surface.card, border: `1px solid ${surface.cardBorder}`,
    borderRadius: radius.xl, boxShadow: surface.popoverShadow, fontSize: font.small,
    color: "inherit",
};

const searchStyle: CSSProperties = {
    width: "100%", minWidth: 0, boxSizing: "border-box",
    border: `1px solid ${surface.cardBorder}`, background: surface.card, color: "inherit",
    padding: `${space.xs}px ${space.sm}px`, borderRadius: radius.md, fontSize: font.small,
    fontFamily: "inherit", lineHeight: leading.normal,
};

const notebookToggleStyle: CSSProperties = {
    flex: "1 1 auto", minWidth: 0, display: "flex", alignItems: "center",
    justifyContent: "space-between", gap: space.xs, textAlign: "left",
    border: `1px solid ${surface.cardBorder}`, background: surface.card, color: "inherit",
    padding: `${space.xs}px ${space.sm}px`, borderRadius: radius.md,
    fontSize: font.small, fontFamily: "inherit", lineHeight: leading.normal, cursor: "pointer",
};

const optionButtonStyle: CSSProperties = {
    display: "flex", alignItems: "center", gap: space.xs, width: "100%", minWidth: 0,
    border: "none", textAlign: "left", cursor: "pointer", color: "inherit",
    borderRadius: radius.sm, padding: `${space.xs}px ${space.sm}px`,
    fontFamily: "inherit", fontSize: font.small, lineHeight: leading.normal,
    background: "transparent",
};

const statusTextStyle: CSSProperties = {
    fontSize: font.micro, color: muted.color, padding: `${space.xs}px ${space.sm}px`,
    lineHeight: leading.tight,
};

const linkButtonStyle: CSSProperties = {
    border: "none", background: "transparent", cursor: "pointer",
    fontSize: font.micro, fontFamily: "inherit", padding: 0, flex: "0 0 auto",
};

function pathParts(hpath: string): { main: string; parent: string } {
    const clean = hpath.replace(/^\/+/, "");
    const parts = clean.split("/").filter(Boolean);
    if (parts.length === 0) {
        return { main: hpath || "/", parent: "" };
    }
    return {
        main: parts[parts.length - 1] ?? hpath,
        parent: parts.slice(0, -1).join(" / "),
    };
}

export function TaskLocationFields(p: TaskLocationFieldsProps) {
    const { t } = useI18n();
    const prefix = p.testIdPrefix ?? "new";
    const triggerTestId = p.triggerTestId ?? `${prefix}-location`;
    const listId = useId();

    const [docState, setDocState] = useState<DocState | null>(null);
    const [reloadTick, setReloadTick] = useState(0);
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<"docs" | "notebooks">("docs");
    const [query, setQuery] = useState("");
    const [highlight, setHighlight] = useState(-1);
    const [resetNotice, setResetNotice] = useState(false);
    const [pos, setPos] = useState<PickerPosition>({ left: space.sm, top: space.sm, width: 360 });
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    const { notebookId, loadDocuments } = p;

    const anchorRef = useRef<HTMLButtonElement | null>(null);
    const popRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const setAnchorRef = useCallback((el: HTMLButtonElement | null): void => {
        anchorRef.current = el;
        setAnchor(el);
    }, []);

    const closePanel = useCallback((returnFocus = false): void => {
        setOpen(false);
        setMode("docs");
        setQuery("");
        setHighlight(-1);
        setResetNotice(false);
        if (returnFocus) {
            anchorRef.current?.focus({ preventScroll: true });
        }
    }, []);

    const openPanel = (): void => {
        setQuery("");
        setHighlight(-1);
        setMode("docs");
        setResetNotice(false);
        setOpen(true);
    };

    useEffect(() => {
        if (!loadDocuments || !notebookId) {
            return;
        }
        let alive = true;
        void loadDocuments(notebookId).then((docs) => {
            if (alive) {
                setDocState({ notebookId, docs, status: "ready" });
            }
        }).catch(() => {
            if (alive) {
                setDocState({ notebookId, docs: [], status: "error" });
            }
        });
        return () => { alive = false; };
    }, [notebookId, loadDocuments, reloadTick]);

    useEffect(() => {
        if (!open) {
            return;
        }
        const onDown = (e: MouseEvent): void => {
            const target = e.target as Node | null;
            if (popRef.current?.contains(target) || anchorRef.current?.contains(target)) {
                return;
            }
            closePanel();
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {
                e.preventDefault();
                closePanel(true);
            }
        };
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [open, closePanel]);

    useLayoutEffect(() => {
        if (!open || !anchor) {
            return;
        }
        const update = (e?: Event): void => {
            const target = e?.target;
            if (target instanceof Node && popRef.current?.contains(target)) {
                return;
            }
            const rect = anchor.getBoundingClientRect();
            const vw = typeof window === "undefined" ? 1200 : (window.innerWidth || 1200);
            const vh = typeof window === "undefined" ? 800 : (window.innerHeight || 800);
            setPos(placeMenu({
                trigger: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
                menu: { w: Math.min(460, Math.max(360, rect.width)), h: 360 },
                viewport: { w: vw, h: vh },
                gap: space.xs,
                margin: space.sm,
            }));
        };
        update();
        window.addEventListener("resize", update);
        document.addEventListener("scroll", update, true);
        return () => {
            window.removeEventListener("resize", update);
            document.removeEventListener("scroll", update, true);
        };
    }, [open, anchor]);

    useEffect(() => {
        if (!open) {
            return;
        }
        const timer = setTimeout(() => {
            if (mode === "docs") {
                searchRef.current?.focus({ preventScroll: true });
                return;
            }
            const pop = popRef.current;
            const selected = pop?.querySelector<HTMLButtonElement>("[data-quipulo-notebook-option][aria-selected='true']");
            const first = pop?.querySelector<HTMLButtonElement>("[data-quipulo-notebook-option]");
            (selected ?? first ?? pop?.querySelector<HTMLButtonElement>("[data-quipulo-location-back]"))?.focus({ preventScroll: true });
        }, 0);
        return () => { clearTimeout(timer); };
    }, [open, mode]);

    const notebookOptions = [
        ...(p.includeDefaultOption === false
            ? []
            : [{ value: "", label: t("calendar.notebookDefault") }]),
        ...p.notebooks.map(nb => ({ value: nb.id, label: notebookOptionLabel(nb) })),
    ];
    if (p.notebookId && !p.notebooks.some(nb => nb.id === p.notebookId)) {
        notebookOptions.push({
            value: p.notebookId,
            label: p.selectedNotebookLabel ?? t("settings.taskNotebookMissing"),
        });
    }
    const selectedNotebookLabel = notebookOptions.find(o => o.value === p.notebookId)?.label
        ?? (p.notebookId || t("calendar.notebookDefault"));

    const docsReady = !p.notebookId || !p.loadDocuments || docState?.notebookId === p.notebookId;
    const loading = !!p.loadDocuments && !!p.notebookId && !docsReady;
    const loadError = docsReady && !!p.notebookId
        && docState?.notebookId === p.notebookId && docState.status === "error";
    const docs = docsReady && docState?.notebookId === p.notebookId ? docState.docs : [];
    const visibleDocs = p.excludeDocId ? docs.filter(d => d.id !== p.excludeDocId) : docs;
    const selectedDoc = p.parentDocId ? docs.find(d => d.id === p.parentDocId) : undefined;
    const missingDoc = !!p.parentDocId && docsReady && !loading && !selectedDoc;
    const selectedParentFallback = p.selectedParentLabel
        ?? (docsReady ? t("settings.taskParentMissing") : t("state.loading"));
    const docSummaryLabel = p.parentDocId
        ? (selectedDoc ? (selectedDoc.hpath || selectedDoc.title) : selectedParentFallback)
        : t("notebook.parentRoot");

    const isDefault = !!p.showDefaultBadge
        && (p.notebookId ?? "") === (p.defaultNotebookId ?? "")
        && (p.parentDocId ?? "") === (p.defaultParentDocId ?? "");

    const normalizedQuery = query.trim().toLowerCase();
    const matchingDocs = normalizedQuery
        ? visibleDocs.filter(d => `${d.title}\n${d.hpath}`.toLowerCase().includes(normalizedQuery))
        : visibleDocs;
    const shownDocs = matchingDocs.slice(0, MAX_VISIBLE_DOCS);
    const hiddenDocCount = matchingDocs.length - shownDocs.length;
    const rows: PickerRow[] = [
        ...(normalizedQuery === "" ? [{ type: "root" as const, value: "" }] : []),
        ...shownDocs.map(d => ({ type: "doc" as const, value: d.id, doc: d })),
    ];
    const rowId = (index: number): string => `${listId}-row-${index}`;

    const selectParent = (value: string): void => {
        p.onChange({ parentDocId: value });
        closePanel(true);
    };
    const selectNotebook = (value: string): void => {
        if (value !== p.notebookId) {
            p.onChange({ notebookId: value, parentDocId: "" });
            setResetNotice(true);
        }
        setMode("docs");
        setQuery("");
        setHighlight(-1);
    };

    const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setHighlight(prev => rows.length === 0 ? -1 : prev < 0 ? 0 : Math.min(rows.length - 1, prev + 1));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHighlight(prev => rows.length === 0 ? -1 : prev <= 0 ? 0 : prev - 1);
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (rows.length > 0) {
                const index = highlight >= 0 && highlight < rows.length ? highlight : 0;
                selectParent(rows[index]?.value ?? "");
            }
        } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closePanel(true);
        }
    };

    const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closePanel(true);
            return;
        }
        if (e.key !== "Tab" || !popRef.current) {
            return;
        }
        const focusable = [...popRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])")]
            .filter(el => el.tabIndex >= 0);
        if (focusable.length === 0) {
            return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !popRef.current.contains(active))) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
        }
    };

    return (
        <div
            data-quipulo-location-fields={prefix}
            style={{ display: "flex", flexDirection: "column", gap: space.xs, flex: 1, minWidth: 0 }}
        >
            <button
                ref={setAnchorRef}
                type="button"
                data-quipulo-control={triggerTestId}
                data-quipulo-location-trigger="1"
                className="b3-select"
                aria-label={t("quickAdd.location")}
                aria-haspopup="dialog"
                aria-expanded={open}
                title={`${selectedNotebookLabel} › ${docSummaryLabel}`}
                onClick={() => { if (open) closePanel(); else openPanel(); }}
                style={{
                    ...controlStyle,
                    gap: space.xs,
                    justifyContent: "space-between",
                    borderColor: open ? color.primaryStrong : surface.cardBorder,
                }}
            >
                <span style={{ display: "flex", alignItems: "center", gap: space.xs, flex: 1, minWidth: 0 }}>
                    <span style={{
                        minWidth: 0, maxWidth: "46%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                    }}>
                        {selectedNotebookLabel}
                    </span>
                    <span aria-hidden="true" style={{ color: muted.color, flex: "0 0 auto" }}>›</span>
                    <span style={{
                        minWidth: 0, flex: "1 1 auto", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                    }}>
                        {docSummaryLabel}
                    </span>
                </span>
                {isDefault && (
                    <span
                        data-quipulo-location-default="1"
                        style={{
                            flex: "0 0 auto", fontSize: font.micro, color: muted.color,
                            background: surface.chipNeutralBg, borderRadius: radius.pill,
                            padding: `${space.hair}px ${space.sm}px`, lineHeight: leading.tight,
                        }}
                    >
                        {t("notebook.defaultBadge")}
                    </span>
                )}
                <span aria-hidden="true" style={{ color: muted.color, flex: "0 0 auto" }}>▾</span>
            </button>
            {open && anchor && createPortal(
                <div
                    ref={popRef}
                    className="quipulo-pop-in"
                    data-quipulo-popover={`${triggerTestId}-location`}
                    role="dialog"
                    aria-label={t("quickAdd.location")}
                    onKeyDown={onPanelKeyDown}
                    style={{
                        ...popStyle,
                        left: pos.left, top: pos.top, width: pos.width,
                        maxHeight: "min(420px, calc(100vh - 16px))",
                        display: "flex", flexDirection: "column", gap: space.xs,
                    }}
                >
                    {mode === "notebooks" ? (
                        <>
                            <div style={{ display: "flex", alignItems: "center", gap: space.xs }}>
                                <button
                                    type="button"
                                    data-quipulo-location-back="1"
                                    aria-label={t("notebook.back")}
                                    onClick={() => { setMode("docs"); }}
                                    style={{
                                        ...linkButtonStyle, border: `1px solid ${surface.cardBorder}`,
                                        borderRadius: radius.md, padding: `${space.xs}px ${space.sm}px`,
                                    }}
                                >
                                    ‹
                                </button>
                                <span style={{ flex: 1, fontSize: font.small, fontWeight: 600 }}>
                                    {t("notebook.chooseNotebook")}
                                </span>
                            </div>
                            <div
                                role="listbox"
                                aria-label={t("notebook.chooseNotebook")}
                                style={{
                                    display: "flex", flexDirection: "column", gap: space.hair,
                                    maxHeight: 280, overflowY: "auto",
                                }}
                            >
                                {notebookOptions.map((o) => {
                                    const selected = o.value === p.notebookId;
                                    return (
                                        <button
                                            key={o.value || "__empty"}
                                            type="button"
                                            role="option"
                                            aria-selected={selected}
                                            data-quipulo-notebook-option={o.value || "__empty"}
                                            onClick={() => selectNotebook(o.value)}
                                            style={{
                                                ...optionButtonStyle,
                                                background: selected ? surface.chipNeutralBg : "transparent",
                                                fontWeight: selected ? 600 : 400,
                                            }}
                                        >
                                            <span style={{
                                                flex: 1, minWidth: 0, overflow: "hidden",
                                                textOverflow: "ellipsis", whiteSpace: "nowrap",
                                            }}>
                                                {o.label}
                                            </span>
                                            {selected && (
                                                <span aria-hidden="true" style={{ color: color.primaryText, flex: "0 0 auto" }}>✓</span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        </>
                    ) : (
                        <>
                            <div style={{ display: "flex", alignItems: "center", gap: space.xs, minWidth: 0 }}>
                                <span style={{ flex: "0 0 auto", fontSize: font.micro, color: muted.color }}>
                                    {t("notebook.notebookLabel")}
                                </span>
                                <button
                                    type="button"
                                    data-quipulo-location-notebook-toggle="1"
                                    aria-label={t("notebook.chooseNotebook")}
                                    onClick={() => { setQuery(""); setHighlight(-1); setMode("notebooks"); }}
                                    style={notebookToggleStyle}
                                >
                                    <span style={{
                                        minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                    }}>
                                        {selectedNotebookLabel}
                                    </span>
                                    <span aria-hidden="true" style={{ color: muted.color, flex: "0 0 auto" }}>▾</span>
                                </button>
                            </div>
                            <input
                                ref={searchRef}
                                type="text"
                                role="combobox"
                                aria-expanded={open}
                                aria-controls={listId}
                                aria-autocomplete="list"
                                aria-activedescendant={highlight >= 0 && rows[highlight] !== undefined ? rowId(highlight) : undefined}
                                data-quipulo-location-search="1"
                                aria-label={t("notebook.docSearchPlaceholder")}
                                placeholder={t("notebook.docSearchPlaceholder")}
                                value={query}
                                onChange={(e) => { setQuery(e.target.value); setHighlight(-1); }}
                                onKeyDown={onSearchKeyDown}
                                style={searchStyle}
                            />
                            {resetNotice && (
                                <div
                                    data-quipulo-location-reset-notice="1"
                                    style={{ fontSize: font.micro, color: muted.color, lineHeight: leading.tight }}
                                >
                                    {t("notebook.switchResetHint")}
                                </div>
                            )}
                            {missingDoc && (
                                <div
                                    data-quipulo-location-missing="1"
                                    style={{ fontSize: font.micro, color: color.dangerText, lineHeight: leading.tight }}
                                >
                                    {selectedParentFallback}
                                </div>
                            )}
                            <div
                                id={listId}
                                role="listbox"
                                aria-label={t("notebook.parentLabel")}
                                style={{
                                    display: "flex", flexDirection: "column", gap: space.hair,
                                    maxHeight: 240, overflowY: "auto",
                                }}
                            >
                                {rows.map((row, index) => {
                                    const selected = row.type === "root" ? p.parentDocId === "" : p.parentDocId === row.value;
                                    const active = highlight === index;
                                    const parts = row.type === "doc" && row.doc ? pathParts(row.doc.hpath) : null;
                                    const rootLabel = t("notebook.parentRoot");
                                    return (
                                        <button
                                            key={row.type === "root" ? "__root" : row.value}
                                            id={rowId(index)}
                                            type="button"
                                            role="option"
                                            aria-selected={selected}
                                            tabIndex={-1}
                                            data-quipulo-option={row.type === "root" ? "__empty" : row.value}
                                            title={row.type === "doc" ? row.doc?.hpath : rootLabel}
                                            onMouseEnter={() => setHighlight(index)}
                                            onClick={() => selectParent(row.value)}
                                            style={{
                                                ...optionButtonStyle,
                                                background: active || selected ? surface.chipNeutralBg : "transparent",
                                            }}
                                        >
                                            <span style={{
                                                flex: 1, minWidth: 0, overflow: "hidden",
                                                textOverflow: "ellipsis", whiteSpace: "nowrap",
                                            }}>
                                                {row.type === "root" ? rootLabel : (
                                                    <>
                                                        <span style={{ fontWeight: selected ? 600 : 500 }}>{parts?.main}</span>
                                                        {parts?.parent && (
                                                            <span style={{ color: muted.color }}> · {parts.parent}</span>
                                                        )}
                                                    </>
                                                )}
                                            </span>
                                            {selected && (
                                                <span aria-hidden="true" style={{ color: color.primaryText, flex: "0 0 auto" }}>✓</span>
                                            )}
                                        </button>
                                    );
                                })}
                                {loading && <div style={statusTextStyle}>{t("state.loading")}</div>}
                                {!loading && !loadError && normalizedQuery !== "" && rows.length === 0 && (
                                    <div style={statusTextStyle}>{t("notebook.noMatchingDocs")}</div>
                                )}
                                {!loading && !loadError && hiddenDocCount > 0 && (
                                    <div style={statusTextStyle}>{t("notebook.moreDocs", { count: hiddenDocCount })}</div>
                                )}
                            </div>
                            {loadError && (
                                <div
                                    role="alert"
                                    style={{
                                        display: "flex", alignItems: "center", justifyContent: "space-between",
                                        gap: space.xs, fontSize: font.micro, color: color.dangerText,
                                    }}
                                >
                                    <span>{t("notebook.docsLoadFailed")}</span>
                                    <button
                                        type="button"
                                        data-quipulo-location-retry="1"
                                        onClick={() => { setDocState(null); setReloadTick(v => v + 1); }}
                                        style={{ ...linkButtonStyle, color: color.primaryText }}
                                    >
                                        {t("action.retry")}
                                    </button>
                                </div>
                            )}
                            <div
                                data-quipulo-location-hint="1"
                                style={{ fontSize: font.micro, color: muted.color, lineHeight: leading.tight }}
                            >
                                {t("notebook.parentHint")}
                            </div>
                        </>
                    )}
                </div>,
                document.body,
            )}
        </div>
    );
}
