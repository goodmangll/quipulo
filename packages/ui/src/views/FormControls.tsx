/**
 * Unified form controls for the desktop plugin: date picker, time picker, searchable combobox.
 * Replaces native date/time/select/datalist whose appearance varies by browser; uses theme tokens + placeMenu viewport positioning.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/context";
import { placeMenu } from "../panel/popover";
import { color, font, leading, muted, radius, space, surface } from "../theme/tokens";
import { monthGrid, monthLabel, shiftMonth, weekdayHeaders } from "./calendar";

const controlStyle: React.CSSProperties = {
    width: "100%", minWidth: 0, boxSizing: "border-box", display: "flex", alignItems: "center",
    justifyContent: "space-between", gap: space.xs, textAlign: "left",
    border: `1px solid ${surface.cardBorder}`, background: surface.card, color: "inherit",
    padding: `${space.xs}px ${space.sm}px`, borderRadius: radius.md, fontSize: font.small,
    fontFamily: "inherit", lineHeight: leading.normal, cursor: "pointer",
};

const popStyle: React.CSSProperties = {
    position: "fixed", zIndex: 70, boxSizing: "border-box", padding: space.sm,
    background: surface.card, border: `1px solid ${surface.cardBorder}`,
    borderRadius: radius.lg, boxShadow: surface.popoverShadow, fontSize: font.small,
    color: "inherit",
};

function useAnchored(anchor: HTMLElement | null, open: boolean, width = 260, height = 300) {
    return useMemo(() => {
        if (!open || !anchor) {
            return { left: space.sm, top: space.sm, width };
        }
        const rect = anchor.getBoundingClientRect();
        const place = placeMenu({
            trigger: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
            menu: { w: width, h: height },
            viewport: { w: typeof window === "undefined" ? 1200 : (window.innerWidth || 1200), h: typeof window === "undefined" ? 800 : (window.innerHeight || 800) },
            gap: space.xs, margin: space.sm,
        });
        return { left: place.left, top: place.top, width: place.width };
    }, [anchor, open, width, height]);
}
function usePopoverDismiss(open: boolean, popRef: React.RefObject<HTMLDivElement | null>, anchor: HTMLElement | null, close: () => void) {
    useEffect(() => {
        if (!open) {
            return;
        }
        const onDown = (e: MouseEvent): void => {
            const t = e.target as Node | null;
            if (popRef.current?.contains(t) || anchor?.contains(t)) {
                return;
            }
            close();
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {
                e.preventDefault();
                close();
                anchor?.focus({ preventScroll: true });
            }
        };
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [open, popRef, anchor, close]);
}

export interface DateFieldProps {
    value: string;
    onChange: (value: string) => void;
    today: string;
    testId: string;
    ariaLabel: string;
    placeholder: string;
    disabled?: boolean;
}
export function DateField(p: DateFieldProps) {
    const { t, locale } = useI18n();
    const [open, setOpen] = useState(false);
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    const setAnchorRef = useCallback((el: HTMLButtonElement | null) => { setAnchor(el); }, []);
    const popRef = useRef<HTMLDivElement>(null);
    const [month, setMonth] = useState((p.value || p.today).replace(/-/g, "").slice(0, 8));
    const pos = useAnchored(anchor, open, 252, 280);
    const close = (): void => setOpen(false);
    usePopoverDismiss(open, popRef, anchor, close);
    const grid = useMemo(() => monthGrid(month || p.today, 1), [month, p.today]);
    const headers = weekdayHeaders(1, locale);
    const selected = p.value.replace(/-/g, "");
    return (
        <>
            <button
                ref={setAnchorRef}
                type="button"
                data-quipulo-control={p.testId}
                className="b3-text-field"
                aria-label={p.ariaLabel}
                aria-haspopup="dialog"
                aria-expanded={open}
                disabled={p.disabled}
                onClick={() => {
                    if (!open && p.value) {
                        setMonth(p.value.replace(/-/g, ""));
                    }
                    setOpen(v => !v);
                }}
                style={{ ...controlStyle, opacity: p.disabled ? 0.55 : 1, cursor: p.disabled ? "default" : "pointer" }}
            >
                <span style={{ color: p.value ? "inherit" : muted.color }}>
                    {p.value || p.placeholder}
                </span>
                <span aria-hidden="true" style={{ color: muted.color }}>▾</span>
            </button>
            {open && anchor && createPortal(
                <div ref={popRef} className="quipulo-pop-in" data-quipulo-popover={p.testId} style={{ ...popStyle, left: pos.left, top: pos.top, width: pos.width }}>
                    <div style={{ display: "flex", alignItems: "center", gap: space.xs, marginBottom: space.xs }}>
                        <button type="button" aria-label="‹" onClick={() => setMonth(m => shiftMonth(m, -1))} style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: space.xs }}>‹</button>
                        <span style={{ flex: 1, textAlign: "center", fontWeight: 600 }}>{monthLabel(month || p.today, locale)}</span>
                        <button type="button" aria-label="›" onClick={() => setMonth(m => shiftMonth(m, 1))} style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: space.xs }}>›</button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", fontSize: font.micro, color: muted.color, textAlign: "center", marginBottom: space.hair }}>
                        {headers.map(h => <span key={h}>{h}</span>)}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: space.hair }}>
                        {grid.flat().map((cell) => {
                            const active = cell.day === selected;
                            return (
                                <button
                                    key={cell.day}
                                    type="button"
                                    data-quipulo-pick-day={cell.day}
                                    onClick={() => { p.onChange(`${cell.day.slice(0, 4)}-${cell.day.slice(4, 6)}-${cell.day.slice(6, 8)}`); close(); anchor?.focus(); }}
                                    style={{
                                        border: "none", cursor: "pointer", borderRadius: radius.sm, padding: `${space.xs}px 0`,
                                        background: active ? color.primaryStrong : "transparent",
                                        color: active ? color.onPrimary : "inherit",
                                        opacity: cell.inMonth ? 1 : muted.normal,
                                        fontWeight: active ? 600 : 400, fontFamily: "inherit", fontSize: font.small,
                                    }}
                                >
                                    {Number(cell.day.slice(6, 8))}
                                </button>
                            );
                        })}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", marginTop: space.xs }}>
                        <button type="button" onClick={() => { p.onChange(`${p.today.slice(0, 4)}-${p.today.slice(4, 6)}-${p.today.slice(6, 8)}`); close(); }} style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", fontSize: font.micro }}>
                            {t("row.dueToday")}
                        </button>
                        {p.value && (
                            <button type="button" data-quipulo-pick-clear="1" onClick={() => { p.onChange(""); close(); }} style={{ border: "none", background: "transparent", color: muted.color, cursor: "pointer", fontSize: font.micro }}>
                                {t("panel.clear")}
                            </button>
                        )}
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
}

export interface TimeFieldProps {
    value: string;
    onChange: (value: string) => void;
    testId: string;
    ariaLabel: string;
    placeholder?: string;
    disabled?: boolean;
}
export function TimeField(p: TimeFieldProps) {
    const { t } = useI18n();
    const [open, setOpen] = useState(false);
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    const setAnchorRef = useCallback((el: HTMLButtonElement | null) => { setAnchor(el); }, []);
    const popRef = useRef<HTMLDivElement>(null);
    const pos = useAnchored(anchor, open, 220, 320);
    const [pickedHour, setPickedHour] = useState<string | null>(null);
    const hour = pickedHour ?? (p.value ? p.value.slice(0, 2) : "09");
    const close = (): void => {
        setPickedHour(null);
        setOpen(false);
    };
    usePopoverDismiss(open, popRef, anchor, close);
    const hours = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
    const minutes = ["00", "15", "30", "45"];
    return (
        <>
            <button
                ref={setAnchorRef}
                type="button"
                data-quipulo-control={p.testId}
                className="b3-text-field"
                aria-label={p.ariaLabel}
                aria-haspopup="dialog"
                aria-expanded={open}
                disabled={p.disabled}
                onClick={() => {
                    if (!open) {
                        setPickedHour(null);
                    }
                    setOpen(v => !v);
                }}
                style={{ ...controlStyle, width: 88, opacity: p.disabled ? 0.55 : 1, cursor: p.disabled ? "default" : "pointer" }}
            >
                <span style={{ color: p.value ? "inherit" : muted.color }}>{p.value || p.placeholder || "--:--"}</span>
                <span aria-hidden="true" style={{ color: muted.color }}>▾</span>
            </button>
            {open && anchor && createPortal(
                <div ref={popRef} className="quipulo-pop-in" data-quipulo-popover={p.testId} style={{ ...popStyle, left: pos.left, top: pos.top, width: pos.width }}>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: space.hair, marginBottom: space.xs }}>
                        {hours.map(h => (
                            <button
                                key={h}
                                type="button"
                                data-quipulo-pick-hour={h}
                                onClick={() => { setPickedHour(h); }}
                                style={{
                                    border: "none", cursor: "pointer", borderRadius: radius.sm, padding: `${space.hair}px 0`,
                                    background: hour === h ? surface.chipNeutralBg : "transparent",
                                    fontWeight: hour === h ? 600 : 400, color: "inherit", fontFamily: "inherit", fontSize: font.micro,
                                }}
                            >
                                {h}
                            </button>
                        ))}
                    </div>
                    <div style={{ display: "flex", gap: space.xs, alignItems: "center", borderTop: `1px solid ${surface.cardBorder}`, paddingTop: space.xs }}>
                        {minutes.map(m => (
                            <button
                                key={m}
                                type="button"
                                data-quipulo-pick-minute={m}
                                onClick={() => { p.onChange(`${hour}:${m}`); close(); anchor?.focus(); }}
                                style={{
                                    flex: 1, border: `1px solid ${surface.cardBorder}`, borderRadius: radius.sm,
                                    background: surface.card, color: "inherit", cursor: "pointer",
                                    fontFamily: "inherit", fontSize: font.small, padding: `${space.xs}px 0`,
                                }}
                            >
                                :{m}
                            </button>
                        ))}
                        <button type="button" data-quipulo-pick-clear="1" onClick={() => { p.onChange(""); close(); }} style={{ border: "none", background: "transparent", color: muted.color, cursor: "pointer", fontSize: font.micro }}>
                            {t("panel.clear")}
                        </button>
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
}

export interface ComboOption { value: string; label: string }
export interface ComboboxProps {
    value: string;
    options: ComboOption[];
    onChange: (value: string) => void;
    testId: string;
    ariaLabel: string;
    placeholder: string;
    searchable?: boolean;
    allowCustom?: boolean;
}
export function Combobox(p: ComboboxProps) {
    const [open, setOpen] = useState(false);
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    const setAnchorRef = useCallback((el: HTMLButtonElement | null) => { setAnchor(el); }, []);
    const [query, setQuery] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);
    const popRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const pos = useAnchored(anchor, open, 280, 240);
    const close = (): void => { setOpen(false); setQuery(""); setActiveIndex(0); };
    usePopoverDismiss(open, popRef, anchor, close);
    useEffect(() => {
        if (open) {
            const timer = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 0);
            return () => clearTimeout(timer);
        }
    }, [open]);
    const selected = p.options.find(o => o.value === p.value);
    const q = query.trim().toLowerCase();
    const filtered = q
        ? p.options.filter(o => o.label.toLowerCase().includes(q))
        : p.options;
    const active = filtered.length === 0 ? -1 : Math.min(Math.max(activeIndex, 0), filtered.length - 1);

    const pick = (value: string): void => {
        p.onChange(value);
        close();
        anchor?.focus();
    };
    const toggleOpen = (): void => {
        const next = !open;
        setOpen(next);
        if (next) {
            setQuery("");
            const selectedIndex = p.options.findIndex(o => o.value === p.value);
            setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
        }
    };
    const onKeyDown = (e: React.KeyboardEvent): void => {
        if (e.key === "ArrowDown" && filtered.length > 0) {
            e.preventDefault();
            setActiveIndex((active + 1) % filtered.length);
            return;
        }
        if (e.key === "ArrowUp" && filtered.length > 0) {
            e.preventDefault();
            setActiveIndex((active - 1 + filtered.length) % filtered.length);
            return;
        }
        if (e.key === "Escape") {
            e.preventDefault();
            close();
            anchor?.focus();
            return;
        }
        if (e.key !== "Enter") {
            return;
        }
        e.preventDefault();
        const custom = query.trim();
        const exact = filtered.some(o => o.value === custom);
        if (p.allowCustom && custom && !exact) {
            pick(custom);
        } else if (active >= 0) {
            pick(filtered[active].value);
        } else if (p.allowCustom && custom) {
            pick(custom);
        }
    };
    return (
        <>
            <button
                ref={setAnchorRef}
                type="button"
                data-quipulo-control={p.testId}
                className="b3-select"
                aria-label={p.ariaLabel}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={toggleOpen}
                onKeyDown={(e) => { if (open) { onKeyDown(e); } }}
                style={{ ...controlStyle, display: "flex" }}
            >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: selected ? "inherit" : muted.color }}>
                    {selected ? selected.label : (p.value || p.placeholder)}
                </span>
                <span aria-hidden="true" style={{ color: muted.color }}>▾</span>
            </button>
            {open && anchor && createPortal(
                <div ref={popRef} className="quipulo-pop-in" data-quipulo-popover={p.testId} style={{ ...popStyle, left: pos.left, top: pos.top, width: pos.width }}>
                    {p.searchable !== false && (
                        <input
                            ref={inputRef}
                            type="text"
                            data-quipulo-combobox-search={p.testId}
                            className="b3-text-field"
                            aria-label={p.ariaLabel}
                            value={query}
                            placeholder={p.placeholder}
                            onChange={(e) => { setQuery(e.target.value); setActiveIndex(0); }}
                            onKeyDown={onKeyDown}
                            style={{ width: "100%", boxSizing: "border-box", marginBottom: space.xs, fontSize: font.small }}
                        />
                    )}
                    <div role="listbox" style={{ maxHeight: 200, overflowY: "auto", display: "flex", flexDirection: "column", gap: space.hair }}>
                        {filtered.map((o, i) => (
                            <button
                                key={o.value || "__empty"}
                                type="button"
                                role="option"
                                aria-selected={o.value === p.value}
                                data-quipulo-option={o.value || "__empty"}
                                onMouseEnter={() => { setActiveIndex(i); }}
                                onClick={() => { pick(o.value); }}
                                style={{
                                    display: "flex", alignItems: "center", gap: space.xs, width: "100%",
                                    border: "none", textAlign: "left", cursor: "pointer",
                                    background: i === active || o.value === p.value ? surface.chipNeutralBg : "transparent",
                                    color: "inherit", borderRadius: radius.sm, padding: `${space.xs}px ${space.sm}px`,
                                    fontFamily: "inherit", fontSize: font.small, fontWeight: o.value === p.value ? 600 : 400,
                                }}
                            >
                                {o.label}
                            </button>
                        ))}
                        {filtered.length === 0 && p.allowCustom && query.trim() !== "" && (
                            <div style={{ fontSize: font.micro, color: muted.color, padding: space.xs }}>
                                {query.trim()}
                            </div>
                        )}
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
}
