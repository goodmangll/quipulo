/**
 * Contrast math — the **single implementation in tests** (shared by `contrast.test.ts` and `mobileContrast.test.ts`).
 *
 * Why a separate file: before `mobileContrast.test.ts`, the formula lived only in `contrast.test.ts`
 * (exported). If two test files each copied the WCAG formula, it could drift while both stay green —
 * exactly the kind of problem this repo kills repeatedly with gates.
 *
 * Name is **deliberately not `*.test.ts`**: it's a utility, not test cases, and shouldn't be collected by vitest.
 */

/** WCAG 2.x relative luminance */
export function luminance(hex: string): number {
    const h = hex.trim().replace(/^#/, "");
    const v = [0, 2, 4]
        .map(i => Number.parseInt(h.slice(i, i + 2), 16) / 255)
        .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

/** WCAG contrast ratio (1 to 21) */
export function contrast(a: string, b: string): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

/** Contrast of a color on the **worst background** (use this with multiple backgrounds, not just brightest) */
export function worstOn(hex: string, backgrounds: string[]): number {
    return Math.min(...backgrounds.map(b => contrast(hex, b)));
}
