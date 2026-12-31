/**
 * Stats: 14-day created / completed trends + distribution of open tasks.
 *
 * Charts are drawn by hand with inline SVG — no chart library. All we draw is "N bars",
 * using less than 1% of a library while carrying a whole extra upgrade burden.
 */

import type { ViewHost } from "./host";
import type { SeriesPoint } from "./stats";
import { parsePriority, priorityKey } from "@quipulo/core/model/priority";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/context";
import { color, font, muted, radius, space, surface } from "../theme/tokens";
import { ErrorState, LoadingState } from "./DataState";
import { INBOX_TITLE, inboxLabel } from "./model";
import { axisScale, axisTicks, barLayout, seriesSummary } from "./stats";

const DAYS = 14;

function priLabel(raw: string, i18n: ReturnType<typeof useI18n>): string {
    if (raw === "0" || raw === "") {
        return i18n.t("priority.unset");
    }
    return i18n.t(priorityKey(parsePriority(raw)));
}

export function Stats({ today, host, refreshKey = 0 }: { today: string; host: ViewHost; refreshKey?: number }) {
    const i18n = useI18n();
    const { t } = i18n;
    const [created, setCreated] = useState<SeriesPoint[]>([]);
    const [done, setDone] = useState<SeriesPoint[]>([]);
    const [byList, setByList] = useState<{ name: string; c: number }[]>([]);
    const [byPri, setByPri] = useState<{ p: string; c: number }[]>([]);
    const [err, setErr] = useState("");
    const [loading, setLoading] = useState(true);
    const [tick, setTick] = useState(0);

    useEffect(() => {
        let alive = true;
        void (async () => {
            try {
                const [tr, dist] = await Promise.all([host.trends(today, DAYS), host.distributions()]);
                if (!alive) {
                    return;
                }
                setCreated(tr.created);
                setDone(tr.done);
                setByList(dist.byList);
                setByPri(dist.byPriority);
                setErr("");
            } catch (e) {
                if (alive) {
                    setErr((e as Error)?.message ?? String(e));
                }
            } finally {
                if (alive) {
                    setLoading(false);
                }
            }
        })();
        return () => { alive = false; };
    }, [host, today, tick, refreshKey]);

    if (loading) {
        return <LoadingState />;
    }
    if (err) {
        return (
            <ErrorState
                message={t("stats.error", { detail: err })}
                onRetry={() => { setErr(""); setLoading(true); setTick(v => v + 1); }}
            />
        );
    }

    return (
        // ★ Scrollable regions must be keyboard-focusable (axe: scrollable-region-focusable)
        <div
            tabIndex={0}
            role="region"
            aria-label={t("stats.region")}
            style={{ overflowY: "auto", padding: space.xl, fontSize: font.base }}
            data-quipulo-stats="1"
        >
            <Section title={t("stats.doneTitle", { days: DAYS })} summary={seriesSummary(done)}
                emptyHint={t("stats.emptyDone", { days: DAYS })}>
                <BarChart points={done} color="var(--b3-theme-primary)" />
            </Section>

            <Section title={t("stats.createdTitle", { days: DAYS })} summary={seriesSummary(created)}
                emptyHint={t("stats.emptyCreated", { days: DAYS })}>
                <BarChart points={created} color={color.chartCreated} />
            </Section>

            <Section title={t("stats.byListTitle")} count={byList.reduce((n, x) => n + x.c, 0)}
                emptyHint={t("stats.emptyOpen")}>
                <HBarChart
                    items={byList.slice(0, 12).map(x => ({ label: x.name === INBOX_TITLE ? inboxLabel(i18n) : x.name, value: x.c }))}
                    color={color.holidayWork}
                />
            </Section>

            <Section title={t("stats.byPriorityTitle")} count={byPri.reduce((n, x) => n + x.c, 0)}
                emptyHint={t("stats.emptyOpen")}>
                <HBarChart
                    items={byPri.map(x => ({ label: priLabel(x.p, i18n), value: x.c }))}
                    color={color.chartDone}
                />
            </Section>
        </div>
    );
}

/**
 * One section = title + one-line readout + chart.
 *
 * The sentence to the right of the title is the **interpretation hook**: it names the total and
 * the busiest day/peak so users don't have to infer them from the bars. When empty it becomes
 * specific guidance — "No data" alone says neither why nor how to get some.
 */
function Section({ title, summary, count, emptyHint, children }: {
    title: string;
    summary?: ReturnType<typeof seriesSummary>;
    count?: number;
    emptyHint?: string;
    children: React.ReactNode;
}) {
    const { t } = useI18n();
    const detail = summary
        ? summary.allZero ? "" : t("stats.summary", { total: summary.total, peak: summary.peak, day: shortDay(summary.peakDay) })
        : count !== undefined ? t("stats.totalOnly", { count }) : "";
    const isEmpty = summary ? summary.allZero : count === 0;
    return (
        <div style={{
            marginBottom: space.lg, padding: space.lg,
            background: surface.card, border: `1px solid ${surface.cardBorder}`,
            borderRadius: radius.xl, boxShadow: surface.cardShadow,
        }}>
            <div style={{ fontWeight: 600, fontSize: font.title, marginBottom: space.sm }}>
                {title}
                {detail && <span style={{ fontWeight: 400, color: muted.color, marginLeft: space.md }}>{detail}</span>}
            </div>
            {isEmpty && emptyHint
                ? <div data-quipulo-stats-empty="1" style={{ color: muted.color }}>{emptyHint}</div>
                : children}
        </div>
    );
}

/** `20261009` → `10-09`; null prints nothing */
function shortDay(day: string | null): string {
    return day ? `${day.slice(4, 6)}-${day.slice(6, 8)}` : "";
}

const H = 90;
/** Width reserved on the left for y-axis numbers */
const AXIS_W = 28;
const PLOT_W = 520;

/**
 * Bar chart.
 *
 * Three chart requirements:
 *   · **Y axis**: upper bound + 0, plus a baseline — otherwise you guess whether a bar is 1 or 40;
 *   · **X axis**: 5 evenly spaced date ticks so every day can be located;
 *   · **Per-bar number**: hover shows "10-09: 3" (`<title>`, also screen-reader content).
 */
function BarChart({ points, color }: { points: SeriesPoint[]; color: string }) {
    const { t } = useI18n();
    if (points.length === 0) {
        return <div style={{ color: muted.color }}>{t("stats.invalidAxis")}</div>;
    }
    const scale = axisScale(points.map(p => p.value));
    const bars = barLayout(points.map(p => p.value), PLOT_W, H);
    const ticks = axisTicks(points.map(p => p.day));
    const barW = Math.max(2, bars[0]?.w ?? 2);
    const barX = (i: number) => Math.round((i + 0.5) * barW);
    return (
        <div style={{ maxWidth: "100%", overflowX: "auto" }}>
            <svg width={AXIS_W + PLOT_W} height={H + 18} style={{ maxWidth: "100%" }}
                role="img" aria-label={t("stats.chartAria", { days: points.length, max: scale.max })}>
                {/* Y axis: 0 and upper bound + three faint grid lines in between */}
                {scale.ticks.map((t) => {
                    const y = H - (scale.max > 0 ? (t / scale.max) * H : 0);
                    return (
                        <g key={t}>
                            <line x1={AXIS_W} x2={AXIS_W + PLOT_W} y1={y} y2={y}
                                stroke={surface.cardBorder} strokeWidth={1} />
                            <text x={AXIS_W - 4} y={y + 3} textAnchor="end"
                                fontSize={font.micro} fill="currentColor" opacity={muted.normal}>{t}</text>
                        </g>
                    );
                })}
                {bars.map((b, i) => (
                    b.h <= 0 ? null : (
                        <rect
                            key={points[i].day}
                            data-quipulo-bar={points[i].day}
                            x={AXIS_W + b.x + 4}
                            y={H - b.h}
                            width={Math.max(2, b.w - 8)}
                            height={b.h}
                            fill={color}
                            rx={radius.xs}
                        >
                            <title>{t("stats.barTitle", { day: shortDay(points[i].day), value: points[i].value })}</title>
                        </rect>
                    )
                ))}
                {ticks.map(t => (
                    <text key={t.i} x={AXIS_W + barX(t.i)} y={H + 13} textAnchor="middle"
                        fontSize={font.micro} fill="currentColor" opacity={muted.normal}>{t.label}</text>
                ))}
            </svg>
        </div>
    );
}

function HBarChart({ items, color }: { items: { label: string; value: number }[]; color: string }) {
    const { t } = useI18n();
    if (items.length === 0) {
        return <div style={{ color: muted.color }}>{t("stats.noData")}</div>;
    }
    const max = Math.max(...items.map(x => x.value), 1);
    return (
        <div>
            {items.map(x => (
                <div key={x.label} data-quipulo-hbar={x.label} style={{ display: "flex", alignItems: "center", gap: space.md, marginBottom: space.xs }}>
                    <span style={{ flex: "0 0 7em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: muted.color }}>
                        {x.label}
                    </span>
                    <span style={{ flex: 1, background: surface.chipNeutralBg, borderRadius: radius.sm, height: 12 }}>
                        <span style={{
                            display: "block", height: "100%", borderRadius: radius.sm,
                            width: `${(x.value / max) * 100}%`, background: color,
                        }} />
                    </span>
                    <span style={{ flex: "0 0 3em", textAlign: "right", color: muted.color }}>{x.value}</span>
                </div>
            ))}
        </div>
    );
}
