/**
 * Calendar "display settings + subscription management" overlay.
 *
 * Presentation + callbacks only: the host persists preferences and handles adding/removing subscriptions (this component does no I/O).
 */

import type { CalendarSub, CalPrefs } from "./host";
import { useState } from "react";
import { useI18n } from "../i18n/context";
import { font, muted, radius, space, surface } from "../theme/tokens";
import { CALENDAR_SUBSCRIPTIONS_ENABLED } from "./featureFlags";

export function CalendarSettings({ prefs, subs, onChange, onAdd, onRemove, onClose }: {
    prefs: CalPrefs;
    subs: CalendarSub[];
    onChange: (patch: Partial<CalPrefs>) => void;
    onAdd: (url: string, name: string) => Promise<boolean> | boolean | void;
    onRemove: (id: string) => void;
    onClose: () => void;
}) {
    const { t, locale } = useI18n();
    const [url, setUrl] = useState("");
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);

    const add = async (): Promise<void> => {
        const u = url.trim();
        if (!u || busy) {
            return;
        }
        setBusy(true);
        try {
            const result = await onAdd(u, name.trim());
            if (result !== false) {
                setUrl("");
                setName("");
            }
        } finally {
            setBusy(false);
        }
    };

    const row = (label: string, checked: boolean, key: keyof CalPrefs) => (
        <label style={{ display: "flex", alignItems: "center", gap: space.sm, fontSize: font.small, padding: `${space.hair}px 0`, cursor: "pointer" }}>
            <input type="checkbox" checked={checked} onChange={e => onChange({ [key]: e.target.checked })} />
            {label}
        </label>
    );

    return (
        <div
            className="quipulo-pop-in"
            data-quipulo-cal-settings="1"
            style={{
                position: "absolute", right: 16, top: 48, zIndex: 30, width: 320,
                background: surface.card, border: `1px solid ${surface.cardBorder}`,
                borderRadius: radius.xl, boxShadow: surface.popoverShadow, padding: space.lg, fontSize: font.small,
            }}
            onClick={e => e.stopPropagation()}
        >
            <div style={{ display: "flex", alignItems: "center", marginBottom: space.xs }}>
                <strong style={{ flex: 1 }}>{t("calendar.settingsTitle")}</strong>
                <a data-quipulo-cal-settings-close aria-label={t("peek.close")} style={{ cursor: "pointer", color: muted.color }} onClick={onClose}>×</a>
            </div>
            {row(t("calendar.showDone"), prefs.showDone, "showDone")}
            {locale === "zh_CN" && row(t("calendar.showLunar"), prefs.showLunar, "showLunar")}
            {locale === "zh_CN" && row(t("calendar.showHoliday"), prefs.showHoliday, "showHoliday")}
            <label style={{ display: "flex", alignItems: "center", gap: space.sm, fontSize: font.small, padding: `${space.hair}px 0` }}>
                <span style={{ flex: 1 }}>{t("calendar.weekStart")}</span>
                <select
                    data-quipulo-cal-weekstart
                    className="b3-select"
                    value={prefs.weekStart}
                    aria-label={t("calendar.weekStartAria")}
                    onChange={e => onChange({ weekStart: e.target.value === "0" ? 0 : 1 })}
                >
                    <option value="1">{t("calendar.weekMonday")}</option>
                    <option value="0">{t("calendar.weekSunday")}</option>
                </select>
            </label>

            {CALENDAR_SUBSCRIPTIONS_ENABLED && (
                <>
                    <div style={{ borderTop: `1px solid ${surface.cardBorder}`, margin: `${space.md}px 0 ${space.sm}px` }} />
                    <strong>{t("calendar.subscriptionsIcs")}</strong>
                    <div style={{ margin: `${space.xs}px 0` }}>
                        {subs.length === 0 && <div style={{ color: muted.color, fontSize: font.micro }}>{t("calendar.noSubscriptions")}</div>}
                        {subs.map(s => (
                            <div key={s.id} data-quipulo-cal-sub={s.id} style={{ display: "flex", alignItems: "center", gap: space.sm, padding: `${space.hair}px 0` }}>
                                <span style={{ width: 10, height: 10, borderRadius: radius.xs, background: s.color, flex: "0 0 auto" }} />
                                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.url}>
                                    {s.name}
                                </span>
                                <a data-quipulo-cal-sub-del={s.id} style={{ cursor: "pointer", color: muted.color }} onClick={() => onRemove(s.id)}>{t("calendar.delete")}</a>
                            </div>
                        ))}
                    </div>
                    <div style={{ display: "flex", gap: space.xs, marginTop: space.xs }}>
                        <input
                            data-quipulo-cal-sub-url
                            className="b3-text-field"
                            placeholder="https://…/calendar.ics"
                            value={url}
                            aria-label={t("calendar.subUrlAria")}
                            onChange={e => setUrl(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") { void add(); } }}
                            style={{ flex: 1, fontSize: font.micro }}
                        />
                        <input
                            data-quipulo-cal-sub-name
                            className="b3-text-field"
                            placeholder={t("calendar.subNamePlaceholder")}
                            value={name}
                            aria-label={t("calendar.subNameAria")}
                            onChange={e => setName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") { void add(); } }}
                            style={{ width: 70, fontSize: font.micro }}
                        />
                        <a data-quipulo-cal-sub-add className="b3-button b3-button--outline" style={{ fontSize: font.micro, cursor: "pointer" }} onClick={() => { void add(); }}>{t("calendar.add")}</a>
                    </div>
                    <div style={{ color: muted.color, fontSize: font.micro, marginTop: space.xs }}>
                        {t("calendar.subNote")}
                    </div>
                </>
            )}
        </div>
    );
}
