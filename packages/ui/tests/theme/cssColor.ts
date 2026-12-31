/**
 * Minimal CSS variable / color-mix evaluator for tests.
 *
 * Why needed: `themeCss.ts` writes semantic colors as CSS expressions (referencing SiYuan `--b3-theme-*`
 * variables then mixing with `color-mix`). The contrast gate must measure the **actual injected expressions**
 * under a theme palette — copying the mixing formula into tests lets both drift and stay green.
 *
 * Supports only the subset `themeCss.ts` actually uses: `var(--x, fallback)` (nestable),
 * `color-mix(in srgb, A p%, B)`, `#rgb/#rrggbb`, and `rgb()/rgba()`.
 */

type RGB = [number, number, number];

/** Find index of `)` matching `(` at `open` (ignores nesting) */
function matchingParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === "(") {
            depth++;
        } else if (s[i] === ")") {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    throw new Error(`Unmatched parentheses: ${s}`);
}

/** Split by top-level separator (not inside parentheses) */
function splitTop(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === "(") {
            depth++;
        } else if (s[i] === ")") {
            depth--;
        } else if (s[i] === sep && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out;
}

function parseHexOrRgb(s: string): RGB {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
    if (m) {
        const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join("") : m[1];
        return [0, 2, 4].map(i => Number.parseInt(h.slice(i, i + 2), 16)) as RGB;
    }
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(s);
    if (rgb) {
        return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    }
    throw new Error(`Unrecognized CSS color: ${s}`);
}

function toHex([r, g, b]: RGB): string {
    return `#${[r, g, b].map(v => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

function evalRgb(
    expr: string,
    definitions: Record<string, string>,
    palette: Record<string, string>,
    stack: Set<string>,
): RGB {
    const s = expr.trim();

    if (s.startsWith("var(")) {
        const close = matchingParen(s, 3);
        const inner = s.slice(4, close);
        const [rawName, ...rest] = splitTop(inner, ",");
        const name = rawName.trim();
        const has = (obj: Record<string, string>, key: string): boolean => Object.keys(obj).includes(key);
        const raw = has(palette, name)
            ? palette[name]
            : has(definitions, name)
                ? definitions[name]
                : undefined;
        if (raw !== undefined) {
            if (stack.has(name)) {
                throw new Error(`CSS variable cycle: ${[...stack, name].join(" -> ")}`);
            }
            stack.add(name);
            try {
                return evalRgb(raw, definitions, palette, stack);
            } finally {
                stack.delete(name);
            }
        }
        if (rest.length > 0) {
            // fallback value may contain commas (nested functions); splitTop already split at top-level commas, so rejoin
            return evalRgb(rest.join(","), definitions, palette, stack);
        }
        throw new Error(`Undefined CSS variable: ${name}`);
    }

    if (s.startsWith("color-mix(")) {
        const close = matchingParen(s, 9);
        const inner = s.slice(10, close);
        const parts = splitTop(inner, ",").map(p => p.trim());
        if (parts.length !== 3 || !parts[0].startsWith("in srgb")) {
            throw new Error(`Only color-mix(in srgb, ...) is supported: ${s}`);
        }
        const part = (p: string): { expr: string; pct?: number } => {
            const m = /^(.*\S)\s+(\d+(?:\.\d+)?)%$/.exec(p);
            return m ? { expr: m[1], pct: Number(m[2]) } : { expr: p };
        };
        const a = part(parts[1]);
        const b = part(parts[2]);
        const wa = a.pct ?? (b.pct !== undefined ? 100 - b.pct : 50);
        const wb = b.pct ?? 100 - wa;
        const sum = wa + wb;
        const ca = evalRgb(a.expr, definitions, palette, stack);
        const cb = evalRgb(b.expr, definitions, palette, stack);
        const t = wa / sum;
        return [0, 1, 2].map(i => ca[i] * t + cb[i] * (1 - t)) as RGB;
    }

    return parseHexOrRgb(s);
}

/** Evaluate a `--quipulo-*` definition under the given SiYuan theme palette, returning `#rrggbb` */
export function resolveColor(
    expr: string,
    definitions: Record<string, string>,
    palette: Record<string, string>,
): string {
    return toHex(evalRgb(expr, definitions, palette, new Set()));
}

/** Resolve the whole `--quipulo-*` variable table under the given theme palette to `#rrggbb` */
export function resolveDefinitions(
    definitions: Record<string, string>,
    palette: Record<string, string>,
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(definitions).map(([name, expr]) => [name, resolveColor(expr, definitions, palette)]),
    );
}
