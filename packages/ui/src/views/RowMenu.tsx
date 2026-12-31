/**
 * Task row "⋯" menu — an in-place popover.
 *
 * ## Why `fixed` + portal to `body`
 *
 * SiYuan's layout is full of `overflow` containers (scrolling lists, Dock, editor). A popover landing
 * inside them gets clipped — showing as "the right side of the menu is cut off" or "it opens off-screen".
 * So: **render into `document.body`** (`createPortal`) + **`position: fixed`** +
 * **viewport coordinates** (computed by `panel/popover.ts`). Missing any one of the three clips it in some environment.
 *
 * ## Why the submenu replaces content in place instead of floating right
 *
 * TickTick's "Move to ›" floats to the right. Here it is **deliberately different**: the task tab may be narrow,
 * and floating right hits the viewport edge and triggers clipping again.
 * Replacing content in place (with a "‹ Back" row) trades one click for eliminating that whole class of edge cases,
 * and shortens the keyboard path too (← goes back without leaving focus).
 *
 * ## Keyboard
 *
 * `↑ ↓` cycles items · `Enter/Space` activates · `→` enters a submenu · `←/Esc` goes back ·
 * `Esc` on the main level closes and returns focus to "⋯". Focus **lands on the first item when entering**,
 * and **returns to the trigger button on close** — otherwise keyboard users get dumped back at the page top.
 */

import type { ViewTask } from "./model";
import type { RowMenuItem } from "./rowMenu";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import { placeMenu } from "../panel/popover";
import { color, font, muted, radius, space, surface } from "../theme/tokens";
import { buildRowMenu } from "./rowMenu";

export interface RowMenuProps {
    task: ViewTask;
    /** Existing list names (`host.lists()`) */
    lists: string[];
    /** Trigger element: used for positioning and for restoring focus on close */
    anchor: HTMLElement | null;
    onClose: () => void;
    onPick: (item: RowMenuItem) => void;
}

/** Menu position: start with a safe value, then correct after measuring real size (avoids flashing to top-left on first frame) */
const INITIAL = { left: -9999, top: -9999, width: 200 };

export function RowMenu({ task, lists, anchor, onClose, onPick }: RowMenuProps): React.ReactPortal {
    const i18n = useI18n();
    const { t } = i18n;
    const groups = buildRowMenu({ task, lists, i18n });
    /** Submenu (null = main level) */
    const [view, setView] = useState<RowMenuItem[] | null>(null);
    const [place, setPlace] = useState(INITIAL);
    const [focusIndex, setFocusIndex] = useState(0);
    const menuRef = useRef<HTMLDivElement>(null);
    const focusTargetsRef = useRef<(HTMLButtonElement | null)[]>([]);

    /** Items at the current level (submenu uses view; main level flattens the groups) */
    const items = view ?? groups.flatMap(g => g.items);

    // ── Positioning: compute after measuring real size; flip/constrain when the viewport can't fit (see panel/popover.ts) ──
    useLayoutEffect(() => {
        const el = menuRef.current;
        const rect = anchor?.getBoundingClientRect();
        if (!el) {
            return;
        }
        const size = { w: el.offsetWidth, h: el.offsetHeight };
        const trigger = rect && (rect.width > 0 || rect.height > 0)
            ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height }
            // Trigger unavailable (element unmounted / test env without layout) → fall back to top-left,
            // at least staying "visible and scrollable" instead of a NaN pushing the popover off-screen
            : { x: space.lg, y: space.lg + space.xxl, w: 0, h: 0 };
        setPlace(placeMenu({
            trigger,
            menu: size,
            viewport: { w: window.innerWidth || 1200, h: window.innerHeight || 800 },
        }));
    }, [anchor, view, groups.length]);

    // Focus the first menu item on open — keyboard users shouldn't need an extra Tab to enter
    useEffect(() => {
        focusTargetsRef.current[focusIndex]?.focus();
    }, [focusIndex, view]);

    // Return focus to "⋯" after closing
    useEffect(() => () => {
        const el = anchor;
        if (el?.isConnected) {
            el.focus();
        }
    }, [anchor]);

    // Close on outside click; also on scroll/resize — the popover uses its **open-time** position,
    // and once the list scrolls it points at another task; leaving it open is worse than closing
    useEffect(() => {
        const onDown = (e: MouseEvent): void => {
            if (!menuRef.current?.contains(e.target as Node)) {
                onClose();
            }
        };
        const close = (): void => onClose();
        document.addEventListener("mousedown", onDown);
        window.addEventListener("scroll", close, true);
        window.addEventListener("resize", close);
        return () => {
            document.removeEventListener("mousedown", onDown);
            window.removeEventListener("scroll", close, true);
            window.removeEventListener("resize", close);
        };
    }, [onClose]);

    /**
     * Close. `returnFocus` is true only for **keyboard/explicit close**:
     * grabbing focus back to the trigger on outside click is wrong — the user is clicking elsewhere.
     */
    const requestClose = useCallback((returnFocus: boolean) => {
        if (returnFocus && anchor?.isConnected) {
            anchor.focus();
        }
        onClose();
    }, [anchor, onClose]);

    const enter = useCallback((item: RowMenuItem) => {
        if (item.submenu) {
            setView(item.submenu);
            setFocusIndex(0);
            return;
        }
        onPick(item);
    }, [onPick]);

    const onKeyDown = (e: React.KeyboardEvent): void => {
        const last = items.length - 1;
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setFocusIndex(i => (i >= last ? 0 : i + 1));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setFocusIndex(i => (i <= 0 ? last : i - 1));
        } else if (e.key === "ArrowRight") {
            const item = items[focusIndex];
            if (item?.submenu) {
                e.preventDefault();
                enter(item);
            }
        } else if (e.key === "ArrowLeft" && view) {
            e.preventDefault();
            setView(null);
            setFocusIndex(0);
        } else if (e.key === "Escape") {
            e.preventDefault();
            if (view) {
                setView(null); // Esc in a submenu = go back one level, not close the whole menu
                setFocusIndex(0);
            } else {
                requestClose(true);
            }
        } else if (e.key === "Enter" || e.key === " ") {
            const item: RowMenuItem | undefined = items[focusIndex];
            if (item !== undefined) {
                e.preventDefault();
                enter(item);
            }
        } else if (e.key === "Tab") {
            // role=menu doesn't trap focus: Tab out should close it, otherwise focus sits in an "invisible menu"
            requestClose(false);
        }
    };

    const surfaceStyle: React.CSSProperties = {
        position: "fixed", left: place.left, top: place.top,
        width: Math.max(place.width, 176),
        maxHeight: `calc(100vh - ${space.xxl}px)`, overflowY: "auto",
        zIndex: 30, padding: space.xs, borderRadius: radius.xl,
        border: `1px solid ${surface.cardBorder}`,
        background: surface.card,
        boxShadow: surface.popoverShadow,
        fontSize: font.small,
    };

    const renderItem = (item: RowMenuItem, i: number) => (
        <button
            key={item.id}
            ref={(el) => { focusTargetsRef.current[i] = el; }}
            type="button"
            data-quipulo-menu-item={item.id}
            // Checked items are semantically "single-choice options" — use menuitemradio instead of menuitem,
            // otherwise aria-checked is invalid in axe
            role={item.checked === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={item.checked}
            onClick={() => enter(item)}
            style={{
                display: "flex", alignItems: "center", gap: space.sm, width: "100%",
                textAlign: "left", padding: `${space.xs}px ${space.md}px`,
                border: "none", background: "transparent", cursor: "pointer",
                borderRadius: radius.md, color: item.danger ? color.dangerText : "inherit",
                fontWeight: item.checked === true ? 600 : 400,
                fontSize: font.small,
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = "var(--b3-list-hover)"; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
        >
            {/* Check indicator: **not conveyed by color alone** (WCAG 1.4.1) — selected is "✓ + bold" */}
            <span aria-hidden="true" style={{ width: "1em", flex: "0 0 auto", opacity: item.checked ? 1 : 0 }}>✓</span>
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {item.label}
            </span>
            {item.submenu && <span aria-hidden="true" style={{ color: muted.color }}>›</span>}
        </button>
    );

    return createPortal(
        <div ref={menuRef} className="quipulo-row-menu quipulo-pop-in" role="menu" aria-label={t("rowMenu.aria")} data-quipulo-row-menu={task.id}
            style={surfaceStyle} onKeyDown={onKeyDown} onClick={(e) => { e.stopPropagation(); }}>
            {view && (
                <button
                    type="button" data-quipulo-menu-item="back" role="menuitem"
                    onClick={() => { setView(null); setFocusIndex(0); }}
                    style={{
                        display: "flex", alignItems: "center", gap: space.sm, width: "100%",
                        textAlign: "left", padding: `${space.xs}px ${space.md}px`,
                        border: "none", background: "transparent", cursor: "pointer",
                        borderRadius: radius.md, color: "inherit", fontSize: font.small,
                    }}
                >
                    <span aria-hidden="true">‹</span> {t("rowMenu.back")}
                </button>
            )}
            {view
                ? view.map((item, i) => renderItem(item, i))
                : groups.map((g, gi) => (
                        <div key={g.id} data-quipulo-menu-group={g.id}
                            style={gi === 0 ? undefined : {
                                marginTop: space.xs, paddingTop: space.xs,
                                borderTop: `1px solid ${surface.cardBorder}`,
                            }}>
                            {g.items.map(item => renderItem(item, groups.flatMap(x => x.items).indexOf(item)))}
                        </div>
                    ))}
        </div>,
        document.body,
    );
}
