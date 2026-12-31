import { describe, expect, it } from "vitest";
import { placeMenu } from "../../src/panel/popover";

/**
 * Tests for the **pure functions** of popover positioning.
 *
 * Why write this first: SiYuan panels and list containers clip overflow (unclear `overflow`),
 * while popovers must overlay lists, expand left, flip at viewport edges — if these decisions live in a component,
 * you can only guess from screenshots; extracted as pure functions, "which side to flip in which case" is pinned down.
 *
 * Coordinates are always **viewport coordinates** (`getBoundingClientRect` space),
 * popovers render with `position: fixed` — the only reliable way around ancestor clipping.
 */
const VIEWPORT = { w: 1200, h: 800 };
const MENU = { w: 200, h: 300 };
const GAP = 4;
const MARGIN = 8;

const at = (x: number, y: number, w = 24, h = 24) => ({ x, y, w, h });

describe("placeMenu · vertical", () => {
    it("trigger in upper viewport half, fits below → expand downward", () => {
        const p = placeMenu({ trigger: at(100, 100), menu: MENU, viewport: VIEWPORT, gap: GAP, margin: MARGIN });
        expect(p.side).toBe("bottom");
        expect(p.top).toBe(100 + 24 + GAP);
    });

    it("doesn't fit below, fits above → flip up, bottom edge sits above trigger", () => {
        const p = placeMenu({ trigger: at(100, 700), menu: MENU, viewport: VIEWPORT, gap: GAP, margin: MARGIN });
        expect(p.side).toBe("top");
        expect(p.top).toBe(700 - GAP - MENU.h);
    });

    it("fits neither above nor below → choose larger side and clamp within viewport (no overflow)", () => {
        // viewport only 400 tall, menu 300: 100 left below, 100 left above → both need clamping
        const p = placeMenu({ trigger: at(100, 50), menu: MENU, viewport: { w: 1200, h: 400 }, gap: GAP, margin: MARGIN });
        expect(p.top).toBeGreaterThanOrEqual(MARGIN);
        expect(p.top + MENU.h).toBeLessThanOrEqual(400 - MARGIN);
    });
});

describe("placeMenu · horizontal", () => {
    it("defaults to left-aligning with trigger", () => {
        const p = placeMenu({ trigger: at(300, 100), menu: MENU, viewport: VIEWPORT, gap: GAP, margin: MARGIN });
        expect(p.align).toBe("left");
        expect(p.left).toBe(300);
    });

    it("doesn't fit on right → right-align (popover right edge aligns with trigger right edge)", () => {
        const p = placeMenu({ trigger: at(1100, 100), menu: MENU, viewport: VIEWPORT, gap: GAP, margin: MARGIN });
        expect(p.align).toBe("right");
        expect(p.left).toBe(1100 + 24 - MENU.w);
    });

    it("right-align still exceeds left edge → clamp to margin", () => {
        const p = placeMenu({ trigger: at(10, 100), menu: MENU, viewport: { w: 120, h: 800 }, gap: GAP, margin: MARGIN });
        expect(p.left).toBeGreaterThanOrEqual(MARGIN);
    });

    it("popover wider than viewport → return usable width (caller narrows instead of overflowing)", () => {
        const p = placeMenu({ trigger: at(10, 100), menu: { w: 2000, h: 100 }, viewport: { w: 300, h: 800 }, gap: GAP, margin: MARGIN });
        expect(p.width).toBe(300 - 2 * MARGIN);
        expect(p.left).toBe(MARGIN);
    });
});
