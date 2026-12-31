import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scanRepo, scanSource } from "./sourceGuard";

describe("i18n source-copy guard", () => {
    it("scanner hits JSX text/string literals in a temp sample and ignores comments", () => {
        const hits = scanSource("fixture.tsx", `// 中文注释不算\nconst x = "硬编码";\nconst y = <div>按钮</div>;\nconst z = \`模板\${1}文本\`;\n`);
        expect(hits.map(h => h.text)).toEqual(["硬编码", "按钮", "模板", "文本"]);
    });

    it("nodes with an i18n-exempt comment are exempt", () => {
        const hits = scanSource("fixture.ts", `// i18n-exempt: data\nconst x = "数据";\n`);
        expect(hits).toEqual([]);
    });

    it("production code has no unexempted hardcoded Chinese (excluding catalog/data whitelist)", () => {
        const hits = scanRepo(resolve(process.cwd()));
        expect(hits, hits.map(h => `${h.file}:${h.line}: ${h.text}`).join("\n")).toEqual([]);
    });
});
