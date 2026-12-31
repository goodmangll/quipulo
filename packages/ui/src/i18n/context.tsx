/**
 * UI locale context.
 *
 * Production mount points (mountTab / mountNavDock / TaskDocBar) inject it explicitly.
 * The default is English so component tests render English by default; tests that verify
 * the zh_CN locale inject `zhI18n` through `I18nProvider`.
 */
import type { I18n } from "@quipulo/i18n";
import type { ReactNode } from "react";
import { enI18n } from "@quipulo/i18n";
import { createContext, useContext } from "react";

const I18nContext = createContext<I18n>(enI18n);

export function I18nProvider({ value, children }: { value: I18n; children: ReactNode }): JSX.Element {
    return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
    return useContext(I18nContext);
}
