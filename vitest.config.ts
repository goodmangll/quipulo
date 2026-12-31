import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { alias } from "./vite.aliases.mjs";

export default defineConfig({
    resolve: {
        alias: {
            ...alias,
            // `siyuan` has only type declarations and no runtime entry; tests use a minimal stub for Setting etc.
            siyuan: resolve(__dirname, "tests/support/siyuanStub.ts"),
        },
    },
    test: {
        // Include .tsx too: panels are React components, and the previous gap was "panels only manually tested"
        include: [
            "tests/**/*.test.ts", "tests/**/*.test.tsx",
            "packages/*/tests/**/*.test.ts", "packages/*/tests/**/*.test.tsx",
            "apps/*/tests/**/*.test.ts", "apps/*/tests/**/*.test.tsx",
        ],
        // Default is node; files needing DOM add `// @vitest-environment happy-dom` on line 1
        environment: "node",
    },
});
