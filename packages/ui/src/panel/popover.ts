/**
 * Popover positioning — **pure functions**, no DOM.
 *
 * ## Why this layer
 *
 * Popovers like the task row's "⋯" menu and the date mini-calendar must **float over the list**. SiYuan's layout is full of
 * `overflow` containers (editor, Dock, scrolling lists), and any `position: absolute` popover that
 * lands inside them gets clipped — appearing as "half the menu shows" or "the right side is cut off".
 *
 * So popovers always use **`position: fixed` + viewport coordinates** (the `getBoundingClientRect` coordinate system).
 * But with fixed positioning, "which way to flip, which edge to align to, when to constrain width" must be computed manually —
 * if this lived in components it could only be guessed from screenshots; as pure functions the edge cases are pinned in tests.
 *
 * ## Coordinate system
 *
 * Everything is in **viewport coordinates**: `trigger` comes from `getBoundingClientRect()`, and the returned `left/top`
 * feed directly into the popover's `left/top` (which itself uses `position: fixed`).
 */

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface Placement {
    /** Viewport coordinates of the popover's top-left corner */
    left: number;
    top: number;
    /**
     * **Maximum usable width** for the popover (less than requested when the viewport can't fit it).
     * Callers should use it as `maxWidth`, not `width` —
     * when content is narrower the popover should shrink with it; forcing full width looks bad.
     */
    width: number;
    /** Opening direction: below or above the trigger */
    side: "top" | "bottom";
    /** Horizontal alignment: aligned to the trigger's left or right edge */
    align: "left" | "right";
}

export interface PlaceMenuOptions {
    /** Trigger element's position (viewport coordinates) */
    trigger: Rect;
    /** Desired popover size (natural size measured from content) */
    menu: { w: number; h: number };
    /** Viewport size */
    viewport: { w: number; h: number };
    /** Gap between popover and trigger */
    gap?: number;
    /** Minimum margin between popover and viewport edges */
    margin?: number;
}

/** Clamp within `[min, max]` (returns `min` when `min > max`; prefer overflowing to returning a negative) */
function clamp(v: number, min: number, max: number): number {
    return Math.max(min, Math.min(v, max));
}

export function placeMenu({ trigger, menu, viewport, gap = 4, margin = 8 }: PlaceMenuOptions): Placement {
    // Constrain width first: a popover wider than the viewport overflows under any alignment
    const width = Math.min(menu.w, Math.max(0, viewport.w - 2 * margin));

    // ── Vertical: prefer below (matches reading direction), only flip up when it doesn't fit ──
    const belowTop = trigger.y + trigger.h + gap;
    const aboveTop = trigger.y - gap - menu.h;
    const fitsBelow = belowTop + menu.h + margin <= viewport.h;
    const fitsAbove = aboveTop >= margin;

    let side: Placement["side"];
    if (fitsBelow) {
        side = "bottom";
    } else if (fitsAbove) {
        side = "top";
    } else {
        // Neither side fits: pick the side with **more remaining space**, then clamp into the viewport —
        // better to cover the trigger than let the menu run off-screen (unreachable content doesn't exist).
        const spaceBelow = viewport.h - (trigger.y + trigger.h) - margin;
        const spaceAbove = trigger.y - margin;
        side = spaceBelow >= spaceAbove ? "bottom" : "top";
    }
    const rawTop = side === "bottom" ? belowTop : aboveTop;
    const top = clamp(rawTop, margin, Math.max(margin, viewport.h - margin - menu.h));

    // ── Horizontal: prefer aligning to the trigger's left edge (natural for row-end buttons) ──
    let align: Placement["align"] = "left";
    let rawLeft = trigger.x;
    if (rawLeft + width + margin > viewport.w) {
        align = "right";
        rawLeft = trigger.x + trigger.w - width;
    }
    const left = clamp(rawLeft, margin, Math.max(margin, viewport.w - margin - width));

    return { left, top, width, side, align };
}
