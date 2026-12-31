/**
 * Source-copy guard scanner: uses the TypeScript AST to find Chinese in string/JSX text
 * (comments do not count), allowing a file whitelist or line-level `i18n-exempt` comments
 * (current or previous line).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

const CJK = /[\u3400-\u9FFF]/;

export const EXEMPT_FILES = new Set([
    // Domain parser vocab / compatible Chinese labels (not consumed by UI catalog)
    "packages/core/src/model/quickAdd.ts",
    "packages/core/src/model/repeat.ts",
    "packages/core/src/model/priority.ts",
    // Persisted data constants, low-level protocol errors, app compatibility fallbacks
    "packages/siyuan-client/src/api/views.ts",
    "packages/siyuan-client/src/api/assets.ts",
    "packages/siyuan-client/src/api/blocks.ts",
    "packages/siyuan-client/src/taskOps.ts",
    // Data tables (lunar/holiday names are Chinese calendar data)
    "packages/ui/src/views/lunar.ts",
    "packages/ui/src/views/holiday.ts",
    // Language format tables/CSS injection content (not React copy; guarded by i18n/theme tests)
    "packages/i18n/src/format.ts",
    "packages/ui/src/theme/themeCss.ts",
]);

const SCAN_ROOTS = [
    "packages/ui/src",
    "packages/i18n/src",
    "packages/core/src",
    "packages/siyuan-client/src",
    "apps/plugin/src",
];

const SKIP_DIRS = new Set(["node_modules", "dist"]);

function walk(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) {
        return out;
    }
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
            if (!SKIP_DIRS.has(name)) {
                walk(p, out);
            }
        } else if (/\.(?:ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) {
            out.push(p);
        }
    }
    return out;
}

export interface Hit {
    file: string;
    line: number;
    text: string;
}

function lineOf(sf: ts.SourceFile, pos: number): number {
    return sf.getLineAndCharacterOfPosition(pos).line;
}

function hasExempt(sf: ts.SourceFile, pos: number): boolean {
    const line = lineOf(sf, pos);
    const lines = sf.text.split("\n");
    const cur = lines[line] ?? "";
    const prev = line > 0 ? lines[line - 1] ?? "" : "";
    return cur.includes("i18n-exempt") || prev.includes("i18n-exempt");
}

/** Scan a source string; returns unexempted CJK text nodes */
export function scanSource(file: string, text: string): Hit[] {
    if (EXEMPT_FILES.has(file)) {
        return [];
    }
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
        file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const hits: Hit[] = [];
    const push = (node: ts.Node, value: string): void => {
        if (!CJK.test(value)) {
            return;
        }
        if (hasExempt(sf, node.getStart(sf))) {
            return;
        }
        const line = lineOf(sf, node.getStart(sf));
        hits.push({ file, line: line + 1, text: value.trim().replace(/\s+/g, " ").slice(0, 80) });
    };
    const visit = (node: ts.Node): void => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
            push(node, node.text);
        } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
            push(node, node.text);
        } else if (ts.isJsxText(node)) {
            push(node, node.text);
        } else if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)) {
            // Attribute strings are already visited as StringLiteral; avoid duplicates here
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return hits;
}

export function scanRepo(root: string): Hit[] {
    const hits: Hit[] = [];
    for (const relRoot of SCAN_ROOTS) {
        for (const abs of walk(resolve(root, relRoot))) {
            const file = relative(root, abs).split("\\").join("/");
            // App/mobile UI copy is excluded from this guard (call sites still guarded by typecheck)
            if (file.startsWith("packages/ui/src/app/") || file.startsWith("packages/ui/src/mobile/")) {
                continue;
            }
            if (file === "apps/plugin/src/kernel.ts") {
                continue;
            }
            hits.push(...scanSource(file, readFileSync(abs, "utf8")));
        }
    }
    return hits;
}
