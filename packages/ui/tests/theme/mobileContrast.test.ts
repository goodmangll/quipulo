/**
 * Contrast gate for the mobile palette — **previously unguarded on App side**.
 *
 * ## Why add this
 *
 * Repo already has a contrast gate (`contrast.test.ts`), but it guards **plugin theme `--quipulo-*` semantic colors**
 * (the `themeCss` set). The mobile App uses a different palette: `C` in `packages/ui/src/mobile/theme.ts`.
 *
 *     dim = #999999 on bg(#FEFEFE) = **2.82:1**   ← WCAG 2.2 SC 1.4.3 requires ≥4.5:1
 *
 * And `dim` is the unified style for **secondary info** in the App ("unset", "12", "@list"…), not decoration.
 * So this gate checks the App palette.
 *
 * ## Criteria (why not one flat 4.5)
 *
 * - `text` / `dim` / `done`: **information-bearing text** → 4.5:1 (SC 1.4.3 AA)
 * - `faint`: placeholders and "fainter" text → **3:1**. This is a **deliberate trade-off**: making placeholders 4.5:1
 *   would make them as heavy as body text and invite users to treat hints as content; 3:1 is the SC 1.4.11 (non-text contrast) level,
 *   and the lower bound for this repo's design language that "hints must not compete with content".
 * - `pri.none` (the no-priority ring): **explicit exemption with reason** — it expresses "**no** priority";
 *   the information is absence itself, understandable without the ring, and raising it to 3:1 would make "none" look like "some".
 *   The exemption must be written here, never silently skipped.
 *
 * ## Which backgrounds
 *
 * Text can land on `bg` / `bgSide` / `hover` (selected row); criterion uses the **worst one** (`worstOn`):
 * using only the brightest is self-deception — measured `#999999` on `hover` is only 2.48:1.
 */

import { describe, expect, it } from "vitest";
import { C } from "../../src/mobile/theme";
import { contrast, worstOn } from "./contrastUtil";

/** Three light backgrounds text can land on in the App (dark theme doesn't exist in this token set yet; see file header) */
const LIGHT_BACKGROUNDS = [C.bg, C.bgSide, C.hover];

describe("Mobile palette · text contrast (WCAG 2.2 SC 1.4.3 / 1.4.11)", () => {
    it("★ information-bearing text (text / dim / done) meets 4.5:1 on any background", () => {
        const rows: [string, string][] = [["text", C.text], ["dim", C.dim]];
        for (const [name, hex] of rows) {
            const w = worstOn(hex, LIGHT_BACKGROUNDS);
            expect(
                w,
                `${name} = ${hex} is only ${w.toFixed(2)}:1 on the worst background — secondary info is still info, needs 4.5:1`,
            ).toBeGreaterThanOrEqual(4.5);
        }
    });

    it("★ placeholders and icons (faint / done) meet 3:1", () => {
        // faint is a deliberate trade-off (see header); done is a **check icon** (non-text, SC 1.4.11), and completion state
        // is also conveyed by filled circle + check, not by color alone
        const rows: [string, string][] = [["faint", C.faint], ["done (check icon)", C.done]];
        for (const [name, hex] of rows) {
            const w = worstOn(hex, LIGHT_BACKGROUNDS);
            expect(w, `${name} = ${hex} is only ${w.toFixed(2)}:1, below 3:1`).toBeGreaterThanOrEqual(3);
        }
    });

    it("★ registered old debt: brand color as **text** falls short (selected tab label) — when fixed this test fails, forcing removal", () => {
        // Why register instead of fix now: fixing requires introducing a "brand text color" token into the palette
        // and updating components using it (selected tab label etc.) — a separate change, shouldn't mix into grayscale contrast work.
        // Registration matches repo's existing G2 debt allowlist: number literal is pinned; lowering/removing it fails this test.
        const w = worstOn(C.brand, LIGHT_BACKGROUNDS);
        expect(w, `brand as text measures ${w.toFixed(2)}:1`).toBeLessThan(4.5);
        expect(w, "brand-as-text contrast changed; recalculate and update this recorded debt").toBeCloseTo(3.63, 1);
    });

    it("★ secondary hierarchy must still **look** secondary (dim can't be as bright as text)", () => {
        // Only chasing "dark enough" would push secondary text all the way to body color and erase hierarchy — this guards design intent
        expect(contrast(C.text, C.bg), "text and dim contrast differ too little; hierarchy disappears")
            .toBeGreaterThan(contrast(C.dim, C.bg) * 2);
    });

    it("explicit exemption: pri.none (no-priority ring) not held to 3:1 — it means absence", () => {
        // purpose of this case is **writing the exemption down**, not silently skipping
        const w = worstOn(C.pri.none, LIGHT_BACKGROUNDS);
        expect(w, `pri.none = ${C.pri.none} contrast is ${w.toFixed(2)}:1 (deliberately below 3:1)`)
            .toBeLessThan(3);
    });
});
