/**
 * **Pure logic layer** of the repo-level gates (unit-testable, no filesystem access).
 *
 * Why in `scripts/` rather than a package's tests: these rules are **cross-package**
 * (must see both `src/` and every package's `src/`); no single package can scan them all.
 */

import { builtinModules } from "node:module";
import { posix } from "node:path";

/**
 * Dependency rules **per package** — different layers have different constraints.
 *
 * Keyed by **`packages/<dir>/` directory name** — new packages must declare policy here,
 * or `checkPackagePolicies` blocks them (no silently unmanaged packages).
 */
const RULES = {
    "@quipulo/core": { match: x => x === "@quipulo/core" || x.startsWith("@quipulo/core/"), why: "core domain package" },
    "@quipulo/i18n": { match: x => x === "@quipulo/i18n" || x.startsWith("@quipulo/i18n/"), why: "i18n base package" },
    "@quipulo/siyuan-client": { match: x => x === "@quipulo/siyuan-client" || x.startsWith("@quipulo/siyuan-client/"), why: "siyuan-client package" },
    "@quipulo/ui": { match: x => x === "@quipulo/ui" || x.startsWith("@quipulo/ui/"), why: "ui package" },
    "react": { match: x => x === "react" || x.startsWith("react/"), why: "React" },
    "react-dom": { match: x => x === "react-dom" || x.startsWith("react-dom/"), why: "React DOM" },
    "siyuan": { match: x => x === "siyuan", why: "SiYuan frontend API (host API; packages must run without the host)" },
    "capacitor": { match: x => x.startsWith("@capacitor/"), why: "Capacitor (app host API)" },
};

/** Forbidden dependencies per package. core cannot even use React (must run in goja); ui is the React layer, so not banned */
export const PACKAGE_FORBIDDEN = {
    "i18n": ["react", "react-dom", "siyuan", "capacitor", "@quipulo/core", "@quipulo/siyuan-client", "@quipulo/ui"],
    "core": ["react", "react-dom", "siyuan", "capacitor", "@quipulo/siyuan-client", "@quipulo/ui"],
    "siyuan-client": ["react", "react-dom", "siyuan", "capacitor", "@quipulo/ui"],
    "ui": ["siyuan", "capacitor"],
};

/** Node builtins (forbidden in all packages — they must run in browser / goja) */
const NODE_BUILTINS = new Set([...builtinModules, ...builtinModules.map(m => `node:${m}`)]);

/** Extract package dir name from path: `packages/core/src/x.ts` → `core`; outside a package → null */
export function packageDirOf(path) {
    const m = /^packages\/([^/]+)\/src\//.exec(path);
    return m ? m[1] : null;
}

/** Collect all static / dynamic imports and requires in a source file */
export function importsOf(text) {
    const out = [];
    const push = (spec) => {
        if (spec) {
            out.push(spec);
        }
    };
    for (const m of text.matchAll(/\bfrom\s*["']([^"']+)["']/g)) {
        push(m[1]);
    }
    for (const m of text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g)) {
        push(m[1]);
    }
    for (const m of text.matchAll(/\brequire\s*\(\s*["']([^"']+)["']/g)) {
        push(m[1]);
    }
    return out;
}

/**
 * Dependency direction gate.
 *
 * @param {{path: string, text: string}[]} files
 */
export function checkSourceDeps(files) {
    const issues = [];
    for (const { path, text } of files) {
        const dir = packageDirOf(path);
        if (dir === null) {
            continue; // Host side is exempt (apps/ is where the host is integrated)
        }
        const forbidden = PACKAGE_FORBIDDEN[dir] ?? [];
        for (const spec of importsOf(text)) {
            for (const key of forbidden) {
                const rule = RULES[key];
                if (rule && rule.match(spec)) {
                    issues.push({ path, message: `Must not import ${spec}: ${rule.why}` });
                }
            }
            if (NODE_BUILTINS.has(spec)) {
                issues.push({ path, message: `Must not import ${spec}: Node built-in (core must run in goja / browser)` });
            }
            // Reverse dependency on host: a relative import escaping the `packages/` tree is a violation.
            // Packages must reference each other by package name (`@quipulo/core/...`), not relative paths.
            if (spec.startsWith(".")) {
                const target = posix.normalize(posix.join(posix.dirname(path), spec));
                if (!target.startsWith("packages/")) {
                    issues.push({ path, message: `Must not reverse-depend on host ${target}: relative import escapes packages/; dependencies are one-way (packages ← host)` });
                }
            }
        }
    }
    return issues;
}

/**
 * New packages must explicitly declare dependency policy — otherwise they silently go unmanaged.
 *
 * @param {{packageSrc: Record<string,string>, policies: Record<string, unknown>}} o
 */
export function checkPackagePolicies({ packageSrc, policies }) {
    const issues = [];
    for (const [name, dir] of Object.entries(packageSrc)) {
        const d = dir.split("/")[1]; // packages/<d>/src
        if (!(d in policies)) {
            issues.push({ path: `${dir}/package.json`, message: `${name} has no dependency policy: declare it explicitly in PACKAGE_FORBIDDEN (no silently unmanaged packages)` });
        }
    }
    return issues;
}

/** `vite.aliases.ts` and `tsconfig.json` paths must point to the same place */
export function checkAliasConsistency({ packageSrc, tsPaths }) {
    const issues = [];
    for (const [name, dir] of Object.entries(packageSrc)) {
        const key = `${name}/*`;
        const mapped = tsPaths?.[key];
        if (!mapped) {
            issues.push({ path: "tsconfig.json", message: `Missing paths["${key}"] — aliases and tsconfig must declare it together` });
            continue;
        }
        const want = `${dir}/*`;
        if (mapped[0] !== want) {
            issues.push({
                path: "tsconfig.json",
                message: `paths["${key}"] = ${mapped[0]} does not match ${dir} in vite.aliases.ts`,
            });
        }
    }
    return issues;
}

/**
 * kernel.js artifact has zero DOM.
 *
 * goja has no DOM — any occurrence means browser APIs leaked into the kernel artifact.
 */
export function checkKernelArtifact(text) {
    const issues = [];
    for (const token of ["document.", "window.", "navigator.", "Intl."]) {
        const n = text.split(token).length - 1;
        if (n > 0) {
            issues.push({ path: "dist/kernel.js", message: `Artifact contains ${token} (${n} occurrences) — goja has no DOM` });
        }
    }
    return issues;
}
