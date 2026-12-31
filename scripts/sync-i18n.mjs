#!/usr/bin/env node
/**
 * Sync the single message catalog from @quipulo/i18n into the SiYuan plugin directory.
 *
 * The SiYuan plugin host loads dictionaries from `i18n/<lang>.json` into `this.i18n` by its own convention;
 * the single source is `packages/i18n/src/locales/`, so this only copies and never hand-edits generated files.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "packages/i18n/src/locales");
const dest = join(root, "apps/plugin/i18n");
mkdirSync(dest, { recursive: true });
for (const name of ["zh_CN.json", "en_US.json"]) {
    copyFileSync(join(src, name), join(dest, name));
}
console.log("Synced plugin i18n directory:", dest);
