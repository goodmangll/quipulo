import { defineConfig } from "vite";
import { alias } from "../../vite.aliases.mjs";

/** Kernel plugin output: runs in goja, IIFE, no require dependency */
export default defineConfig({
    resolve: { alias },
    build: {
        lib: {
            entry: "src/kernel.ts",
            formats: ["iife"],
            name: "QuipuloKernel",
            fileName: () => "kernel.js",
        },
        outDir: "dist",
        emptyOutDir: false,
        minify: false,
        target: "es2018",
    },
});
