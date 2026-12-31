import { describe, expect, it } from "vitest";
import {
    checkAliasConsistency, checkKernelArtifact, checkPackagePolicies, checkSourceDeps,
} from "../../scripts/lib/checkDeps.mjs";

const CORE = "packages/core/src/model/date.ts";
const HOSTFILE = "apps/plugin/src/plugin.ts";
const f = (path: string, text: string) => ({ path, text });

describe("packages/core must not import platform dependencies", () => {
    it("imports react → errors", () => {
        const issues = checkSourceDeps([f(CORE, "import React from \"react\";")]);
        expect(issues).toHaveLength(1);
        expect(issues[0].path).toBe(CORE);
        expect(issues[0].message).toContain("react");
    });

    it("imports react-dom → errors", () => {
        expect(checkSourceDeps([f(CORE, "import { createRoot } from \"react-dom/client\";")])).toHaveLength(1);
    });

    it("imports siyuan → errors (core must run in goja)", () => {
        expect(checkSourceDeps([f(CORE, "import { fetchPost } from \"siyuan\";")])).toHaveLength(1);
    });

    it("imports node: builtins → errors", () => {
        expect(checkSourceDeps([f(CORE, "import { join } from \"node:path\";")])).toHaveLength(1);
        expect(checkSourceDeps([f(CORE, "import fs from \"fs\";")])).toHaveLength(1);
    });

    it("imports @capacitor/* → errors", () => {
        expect(checkSourceDeps([f(CORE, "import { LocalNotifications } from \"@capacitor/local-notifications\";")])).toHaveLength(1);
    });

    it("pure relative imports and @quipulo/core itself → no error", () => {
        const issues = checkSourceDeps([
            f(CORE, "import { toDateStr } from \"./date\";\nimport { ATTR } from \"@quipulo/core/model/attrs\";\nimport type { X } from \"../notify/types\";"),
        ]);
        expect(issues).toEqual([]);
    });

    it("host side importing siyuan is normal (apps/ integrates the host)", () => {
        expect(checkSourceDeps([f(HOSTFILE, "import { Plugin, openTab } from \"siyuan\";")])).toEqual([]);
    });

    it("type-only imports also count (erased at build, but dependency direction must be clean)", () => {
        expect(checkSourceDeps([f(CORE, "import type { Plugin } from \"siyuan\";")])).toHaveLength(1);
    });
});

describe("per-package policy: ui allows React, but no package may import siyuan", () => {
    const UI = "packages/ui/src/views/TaskRow.tsx";
    const CLIENT = "packages/siyuan-client/src/api/blocks.ts";

    it("ui importing react / react-dom is **normal** (it is the React layer)", () => {
        expect(checkSourceDeps([f(UI, "import { useState } from \"react\";")])).toEqual([]);
        expect(checkSourceDeps([f(UI, "import { createRoot } from \"react-dom/client\";")])).toEqual([]);
    });

    it("ui imports siyuan → errors (host APIs only in apps/)", () => {
        const issues = checkSourceDeps([f(UI, "import { openTab } from \"siyuan\";")]);
        expect(issues).toHaveLength(1);
        expect(issues[0].message).toContain("siyuan");
    });

    it("siyuan-client imports react → errors (must not depend on view layer)", () => {
        expect(checkSourceDeps([f(CLIENT, "import React from \"react\";")])).toHaveLength(1);
    });

    it("siyuan-client imports siyuan → errors (transport is injected by host)", () => {
        expect(checkSourceDeps([f(CLIENT, "import { fetchPost } from \"siyuan\";")])).toHaveLength(1);
    });

    it("any package importing node: builtins → errors", () => {
        expect(checkSourceDeps([f(UI, "import { join } from \"node:path\";")])).toHaveLength(1);
        expect(checkSourceDeps([f(CLIENT, "import fs from \"fs\";")])).toHaveLength(1);
    });

    it("@quipulo/i18n zero deps: importing core / ui / siyuan-client / react / siyuan all error", () => {
        const I18N = "packages/i18n/src/index.ts";
        for (const spec of [
            "@quipulo/core/model/date", "@quipulo/ui/views/model", "@quipulo/siyuan-client/api/blocks",
            "react", "siyuan",
        ]) {
            const issues = checkSourceDeps([f(I18N, `import type { X } from "${spec}";`)]);
            expect(issues, spec).toHaveLength(1);
            expect(issues[0].message).toContain(spec.split("/").slice(0, 2).join("/"));
        }
        expect(checkSourceDeps([f(I18N, "import { createI18n } from \"./format\";")])).toEqual([]);
    });

    it("core must not depend on siyuan-client / ui; siyuan-client must not depend on ui", () => {
        expect(checkSourceDeps([f(CORE, "import { runSql } from \"@quipulo/siyuan-client/api/blocks\";")])).toHaveLength(1);
        expect(checkSourceDeps([f(CORE, "import type { I18n } from \"@quipulo/ui/views/host\";")])).toHaveLength(1);
        expect(checkSourceDeps([f(CLIENT, "import type { ViewHost } from \"@quipulo/ui/views/host\";")])).toHaveLength(1);
    });
});

describe("new packages must explicitly declare policy (no silent unmanaged packages)", () => {
    it("PACKAGE_SRC and policy table must correspond one-to-one", () => {
        expect(checkPackagePolicies({
            packageSrc: { "@quipulo/core": "packages/core/src", "@quipulo/newpkg": "packages/newpkg/src" },
            policies: { core: { forbid: ["react"] } },
        })).toHaveLength(1);
    });

    it("same names and count → passes", () => {
        expect(checkPackagePolicies({
            packageSrc: { "@quipulo/core": "packages/core/src" },
            policies: { core: { forbid: ["react"] } },
        })).toEqual([]);
    });
});

describe("packages must not depend on the host", () => {
    it("core imports plugin source src/ → errors", () => {
        const issues = checkSourceDeps([f(CORE, "import { runSql } from \"../../../../src/api/blocks\";")]);
        expect(issues).toHaveLength(1);
        expect(issues[0].message).toContain("reverse-depend on host");
    });

    it("core imports apps/* → errors", () => {
        expect(checkSourceDeps([f(CORE, "import { x } from \"../../../../apps/plugin/src/plugin\";")])).toHaveLength(1);
    });
});

describe("single source of aliases: vite.aliases and tsconfig.paths must match", () => {
    it("consistent → passes", () => {
        expect(checkAliasConsistency({
            packageSrc: { "@quipulo/core": "packages/core/src" },
            tsPaths: { "@quipulo/core/*": ["packages/core/src/*"] },
        })).toEqual([]);
    });

    it("tsconfig missing one entry → errors", () => {
        const issues = checkAliasConsistency({
            packageSrc: { "@quipulo/core": "packages/core/src" },
            tsPaths: {},
        });
        expect(issues).toHaveLength(1);
        expect(issues[0].message).toContain("@quipulo/core");
    });

    it("both point to different dirs → errors", () => {
        const issues = checkAliasConsistency({
            packageSrc: { "@quipulo/core": "packages/core/src" },
            tsPaths: { "@quipulo/core/*": ["packages/core/other/*"] },
        });
        expect(issues).toHaveLength(1);
        expect(issues[0].message).toContain("does not match");
    });
});

describe("kernel.js artifact has zero DOM", () => {
    it("document. appears → errors", () => {
        const issues = checkKernelArtifact("var x = document.createElement(\"div\");");
        expect(issues).toHaveLength(1);
        expect(issues[0].message).toContain("document");
    });

    it("window. appears → errors", () => {
        expect(checkKernelArtifact("window.location.href")).toHaveLength(1);
    });

    it("clean artifact → passes", () => {
        expect(checkKernelArtifact("var a = 1; function f(){ return a; }")).toEqual([]);
    });

    it("Intl. / navigator. appears → errors (goja lacks these globals)", () => {
        expect(checkKernelArtifact("new Intl.PluralRules('en')")).toHaveLength(1);
        expect(checkKernelArtifact("navigator.language")).toHaveLength(1);
    });
});
