/**
 * Quipulo navigation in SiYuan's left dock.
 *
 * Independent of TabApp: clicking an item only calls host.selectView() (the plugin switches views + activates/opens a Tab),
 * and the current selection comes back through host.subscribeView(). This keeps navigation and Tab from holding duplicate view state.
 */

import type { ViewId } from "./host";
import type { SmartListId } from "./query";
import type { ViewCounts } from "./viewNav";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/context";
import { font, muted, radius, space, surface } from "../theme/tokens";
import { VIEW_TABS } from "./host";
import { Icon } from "./icons";

export interface NavDockHost {
    today: () => string;
    counts: (today: string) => Promise<ViewCounts>;
    currentView: () => ViewId;
    subscribeView: (fn: (view: ViewId) => void) => () => void;
    selectView: (view: ViewId) => void;
    /** Live counts published by the Tab; null when no Tab is open */
    currentCounts?: () => ViewCounts | null;
    subscribeCounts?: (fn: (counts: ViewCounts | null) => void) => () => void;
    /** Task data changed (used to refresh counts when the Tab is closed) */
    subscribe?: (fn: () => void) => () => void;
    /** Explicit new-task entry: switch to "Today" and focus the new-task input at the top of the list */
    newTask?: () => void;
}

export function NavDock({ host }: { host: NavDockHost }): JSX.Element {
    const { t } = useI18n();
    const [view, setView] = useState<ViewId>(() => host.currentView());
    const [counts, setCounts] = useState<ViewCounts | null>(() => host.currentCounts?.() ?? null);
    const generationRef = useRef(0);

    useEffect(() => host.subscribeView(setView), [host]);

    useEffect(() => {
        if (!host.subscribeCounts) {
            return;
        }
        const unsubscribe = host.subscribeCounts((c) => {
            // Numbers published by the Tab are always fresher than the dock's own query: invalidate any fallback query still in flight
            generationRef.current += 1;
            setCounts(c);
        });
        return unsubscribe;
    }, [host]);

    useEffect(() => {
        let alive = true;
        const load = (): void => {
            const gen = generationRef.current;
            void host.counts(host.today()).then((c) => {
                if (alive && generationRef.current === gen) {
                    setCounts(c);
                }
            }).catch(() => {
                // Counts are auxiliary info; failure must not block navigation itself
            });
        };
        if (!host.currentCounts?.()) {
            load();
        }
        const unsubscribe = host.subscribe?.(load);
        return () => {
            alive = false;
            unsubscribe?.();
        };
    }, [host]);

    const smart = VIEW_TABS.filter(t => t.group === "smart");
    const owned = VIEW_TABS.filter(t => t.group === "view");

    return (
        <nav
            className="quipulo-nav-dock"
            aria-label={t("nav.aria")}
            style={{
                height: "100%", overflowY: "auto", boxSizing: "border-box",
                padding: `${space.md}px ${space.sm}px`, fontSize: font.small,
            }}
        >
            <div style={{
                display: "flex", alignItems: "center", gap: space.sm,
                padding: `${space.xs}px ${space.md}px ${space.md}px`,
            }}>
                <span style={{ flex: 1, fontSize: font.title, fontWeight: 600 }}>{t("brand.name")}</span>
                {host.newTask !== undefined && (
                    <button
                        type="button"
                        data-quipulo-nav-new="1"
                        onClick={host.newTask}
                        style={{
                            border: `1px solid ${surface.cardBorder}`, background: surface.card,
                            color: "inherit", cursor: "pointer", fontFamily: "inherit",
                            fontSize: font.micro, padding: `${space.hair}px ${space.sm}px`,
                            borderRadius: radius.md, fontWeight: 500,
                        }}
                    >
                        ＋ {t("nav.newTask")}
                    </button>
                )}
            </div>
            <div style={{ fontSize: font.micro, color: muted.color, padding: `${space.xs}px ${space.md}px` }}>{t("nav.smartLists")}</div>
            {smart.map(item => (
                <NavItem key={item.id} id={item.id} icon={item.icon} label={t(item.labelKey)} count={counts?.[item.id as SmartListId]}
                    active={view === item.id} onClick={() => host.selectView(item.id)} />
            ))}
            <div style={{ fontSize: font.micro, color: muted.color, padding: `${space.lg}px ${space.md}px ${space.xs}px` }}>{t("nav.views")}</div>
            {owned.map(item => (
                <NavItem key={item.id} id={item.id} icon={item.icon} label={t(item.labelKey)}
                    active={view === item.id} onClick={() => host.selectView(item.id)} />
            ))}
        </nav>
    );
}

function NavItem({ id, icon, label, count, active, onClick }: {
    id: string; icon: string; label: string; count?: number; active: boolean; onClick: () => void;
}) {
    const [hovered, setHovered] = useState(false);
    return (
        <button
            type="button"
            data-quipulo-nav={id}
            aria-current={active ? "page" : undefined}
            onClick={onClick}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onFocus={() => setHovered(true)}
            onBlur={() => setHovered(false)}
            style={{
                display: "flex", width: "100%", boxSizing: "border-box", alignItems: "center", gap: space.sm,
                padding: `${space.sm}px ${space.md}px`, borderRadius: radius.md, cursor: "pointer",
                background: active || hovered ? surface.chipNeutralBg : "transparent",
                border: `1px solid ${active ? surface.cardBorder : "transparent"}`,
                boxShadow: active ? surface.cardShadow : undefined,
                color: "inherit", fontFamily: "inherit", fontSize: font.small, textAlign: "left",
                overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
                fontWeight: active ? 600 : 400,
            }}
        >
            <Icon name={icon} />
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
            {count !== undefined && count > 0 && (
                <span style={{ fontSize: font.micro, color: muted.color }}>{count}</span>
            )}
        </button>
    );
}
