import type { I18n } from "@quipulo/i18n";
import type { Root } from "react-dom/client";
import type { ViewHost, ViewId } from "./host";
/** Mount the view layer's React root onto the Tab container. */
import { zhI18n } from "@quipulo/i18n";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "../i18n/context";
import { TabApp } from "./TabApp";

export interface TabHandle {
    unmount: () => void;
}

export function mountTab(el: HTMLElement, host: ViewHost, i18n: I18n = zhI18n, initialView?: ViewId): TabHandle {
    el.classList.add("quipulo-tab-root");
    el.style.height = "100%";
    const root: Root = createRoot(el);
    root.render(
        <I18nProvider value={i18n}>
            <TabApp host={host} initialView={initialView} />
        </I18nProvider>,
    );
    return {
        unmount: () => root.unmount(),
    };
}
