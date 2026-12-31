/**
 * Rename-whole-list dialog.
 *
 * Kept separate from the sidebar row so the merge hint and empty-name validation stay testable.
 * Enter submits, Esc cancels, and clicking the backdrop cancels; an unchanged name closes without
 * calling the host.
 */
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import { color, font, leading, muted, radius, space, surface } from "../theme/tokens";

export interface ListRenameDialogProps {
    /** Current list name */
    name: string;
    /** Existing list names, used to show that the target name will merge into an existing list */
    existingLists: string[];
    onCancel: () => void;
    onSubmit: (nextName: string) => void;
}

export function ListRenameDialog(p: ListRenameDialogProps) {
    const { t } = useI18n();
    const [value, setValue] = useState(p.name);
    const dialogRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const trimmed = value.trim();
    const empty = trimmed.length === 0;
    const unchanged = trimmed === p.name;
    const merge = !empty && !unchanged && p.existingLists.includes(trimmed);

    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
    }, []);

    const submit = (): void => {
        if (empty) {
            return;
        }
        if (unchanged) {
            p.onCancel();
            return;
        }
        p.onSubmit(trimmed);
    };

    const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
        if (e.nativeEvent.isComposing) {
            return;
        }
        if (e.key === "Escape") {
            e.preventDefault();
            p.onCancel();
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            submit();
            return;
        }
        if (e.key !== "Tab") {
            return;
        }
        const scope = dialogRef.current;
        if (!scope) {
            return;
        }
        const focusables = [...scope.querySelectorAll<HTMLElement>(
            "input:not([disabled]), button:not([disabled])",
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
    };

    const button: React.CSSProperties = {
        border: "none", background: "transparent", cursor: "pointer",
        fontFamily: "inherit", fontSize: font.small, padding: `${space.xs}px ${space.sm}px`,
        borderRadius: radius.md, color: "inherit",
    };

    return createPortal(
        <div
            className="quipulo-dialog-backdrop"
            data-quipulo-list-rename-backdrop="1"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                    p.onCancel();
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
                className="quipulo-pop-in"
                data-quipulo-list-rename-dialog={p.name}
                role="dialog"
                aria-modal="true"
                aria-label={t("calendar.renameList")}
                onKeyDown={onKeyDown}
                style={{
                    width: "min(360px, calc(100vw - 32px))",
                    boxSizing: "border-box",
                    padding: space.xl,
                    background: surface.card,
                    border: `1px solid ${surface.cardBorder}`,
                    borderRadius: radius.xl,
                    boxShadow: surface.popoverShadow,
                    color: "inherit",
                    fontSize: font.small,
                }}
            >
                <div style={{ fontSize: font.title, fontWeight: 600, marginBottom: space.sm }}>
                    {t("calendar.renameList")}
                </div>
                <input
                    ref={inputRef}
                    type="text"
                    data-quipulo-list-rename-input="1"
                    className="b3-text-field"
                    aria-label={t("calendar.renameListAria")}
                    aria-invalid={empty}
                    value={value}
                    onChange={(e) => { setValue(e.target.value); }}
                    style={{ width: "100%", boxSizing: "border-box", fontSize: font.base }}
                />
                {empty && (
                    <div
                        data-quipulo-list-rename-error="1"
                        style={{ marginTop: space.xs, color: color.dangerText, fontSize: font.micro, lineHeight: leading.tight }}
                    >
                        {t("calendar.renameListEmpty")}
                    </div>
                )}
                {merge && (
                    <div
                        data-quipulo-list-rename-merge="1"
                        style={{ marginTop: space.xs, color: muted.color, fontSize: font.micro, lineHeight: leading.tight }}
                    >
                        {t("calendar.renameListMergeHint", { name: trimmed })}
                    </div>
                )}
                <div style={{ display: "flex", justifyContent: "flex-end", gap: space.xs, marginTop: space.lg }}>
                    <button type="button" data-quipulo-list-rename-cancel="1" style={button} onClick={p.onCancel}>
                        {t("action.cancel")}
                    </button>
                    <button
                        type="button"
                        data-quipulo-list-rename-save="1"
                        disabled={empty}
                        onClick={submit}
                        style={{
                            border: "none",
                            cursor: empty ? "default" : "pointer",
                            fontFamily: "inherit",
                            fontSize: font.small,
                            padding: `${space.xs}px ${space.lg}px`,
                            borderRadius: radius.lg,
                            background: color.primaryStrong,
                            color: color.onPrimary,
                            fontWeight: 600,
                            opacity: empty ? 0.55 : 1,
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
