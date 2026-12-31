/**
 * The "Convert to task" entry in the document title icon menu.
 *
 * SiYuan fires `click-editortitleicon` and opens the menu when the icon left of the
 * document title is clicked; this is the official way for plugins to add a document-level
 * entry. The entry appears only on **non-task documents**;
 * clicking writes `custom-quipulo-task=1` in place (no new document, no move, no delete).
 */

import type { I18n } from "@quipulo/i18n";
import { buildDocTitleMenuItems } from "@quipulo/ui/panel/blockMenu";
import { injectTitleMenu } from "../ui/blockMenuDom";

export interface TitleIconEventDetail {
    protyle?: {
        element?: HTMLElement;
        block?: { rootID?: string; id?: string };
    };
    data?: { rootID?: string; id?: string };
}

export interface TitleMenuBus {
    on: (type: "click-editortitleicon", fn: (event: CustomEvent) => void) => void;
}

export interface TitleMenuDeps {
    isTask: (id: string) => boolean;
    markAsTask: (id: string, protyleEl: HTMLElement | null) => Promise<void>;
    demoteTask?: (id: string, protyleEl: HTMLElement | null) => Promise<void>;
    i18n: I18n;
    doc?: Document;
    schedule?: (fn: () => void) => void;
}

export function bindTitleIconMenu(bus: TitleMenuBus, deps: TitleMenuDeps): void {
    bus.on("click-editortitleicon", (event) => {
        try {
            const detail = event.detail as TitleIconEventDetail | undefined;
            const id = detail?.protyle?.block?.rootID
                ?? detail?.protyle?.block?.id
                ?? detail?.data?.rootID
                ?? detail?.data?.id;
            if (!id) {
                return;
            }
            const protyleEl = detail?.protyle?.element ?? null;
            const items = buildDocTitleMenuItems({ id, isTask: deps.isTask(id) }, {
                i18n: deps.i18n,
                markAsTask: async (target) => { await deps.markAsTask(target, protyleEl); },
                demoteTask: async (target) => { await deps.demoteTask?.(target, protyleEl); },
            });
            if (items.length === 0) {
                return;
            }
            const schedule = deps.schedule ?? ((fn: () => void) => { setTimeout(fn, 0); });
            schedule(() => {
                injectTitleMenu(deps.doc ?? document, items, "iconQuipulo");
            });
        } catch (e) {
            // i18n-exempt: developer console log
            console.error(`[Quipulo] title menu injection failed: ${String((e as Error)?.message ?? e)}`);
        }
    });
}
