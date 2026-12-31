import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { alias } from "../../vite.aliases.mjs";

export default defineConfig({
    plugins: [react()],
    // packages/* are not built separately; read source directly
    resolve: { alias },
    // ⚠️ Required: React picks its dev/prod build via process.env.NODE_ENV,
    //    and the browser has no process — without this define the plugin throws at import time
    //    ReferenceError: process is not defined (manifesting as "the plugin silently fails to load").
    define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
    },
    build: {
        lib: {
            entry: "src/plugin.ts",
            formats: ["cjs"],
            fileName: () => "index.js",
        },
        rollupOptions: {
            // SiYuan injects this module at runtime; React is bundled into the package (the plugin bundle must be self-contained)
            external: ["siyuan"],
            output: { exports: "named" },
        },
        outDir: "dist",
        emptyOutDir: true,
        minify: "esbuild",
        target: "es2020",
    },
});
