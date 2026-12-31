import type { I18n } from "@quipulo/i18n";
import type { Root } from "react-dom/client";
import type { NavDockHost } from "./NavDock";
import { zhI18n } from "@quipulo/i18n";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "../i18n/context";
import { NavDock } from "./NavDock";

export interface NavDockHandle {
    unmount: () => void;
}

export function mountNavDock(el: HTMLElement, host: NavDockHost, i18n: I18n = zhI18n): NavDockHandle {
    el.classList.add("quipulo-nav-dock-root");
    el.style.height = "100%";
    const root: Root = createRoot(el);
    root.render(
        <I18nProvider value={i18n}>
            <NavDock host={host} />
        </I18nProvider>,
    );
    return {
        unmount: () => root.unmount(),
    };
}
