import type { ViewTask } from "@quipulo/ui/views/model";
import type { ReactNode } from "react";
import type { IconProps } from "./icons";
import { C, F, S } from "@quipulo/ui/mobile/theme";
import { formatDue } from "@quipulo/ui/views/model";
/**
 * Mobile primitives: top bar · icon button · outlined pill · task row · group header · empty state · toast.
 *
 * Visual rules from the design language:
 *   one brand color · large neutral areas · semantic color · hierarchy via size+gray scale · generous whitespace · icon set (1.8 stroke)
 * Colors/sizes all come from `@quipulo/ui/mobile/theme` (**single token source**, no copying or literals).
 */
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "./icons";

/* ── Styles ──────────────────────────────────────────────────────────────
 * Placed at the **top** of the file (not after components): referencing it inside components is use-before-define.
 * Although safe at runtime (component render happens after module init), `ts/no-use-before-define`
 * catches it via TDZ rules — raising the constant beats disabling the rule.
 */
const s = StyleSheet.create({
    top: {
        flexDirection: "row", alignItems: "center", minHeight: 52,
        borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, backgroundColor: C.bg,
    },
    topTitle: { flex: 1, fontSize: F.title, fontWeight: "700", color: C.brand, includeFontPadding: false },
    topRight: { flexDirection: "row", alignItems: "center", paddingRight: 4 },
    iconBtn: { width: S.touch, height: S.touch, alignItems: "center", justifyContent: "center" },
    pill: {
        flexDirection: "row", alignItems: "center", gap: 6,
        paddingHorizontal: 12, height: 34, borderRadius: 17, borderWidth: 1,
    },
    row: { flexDirection: "row", alignItems: "center", minHeight: S.rowH, paddingRight: S.gutter },
    rowMain: { flex: 1, justifyContent: "center", paddingVertical: 6 },
    rowTitle: { fontSize: F.row, color: C.text, includeFontPadding: false },
    rowMeta: { fontSize: F.meta, color: C.dim, marginTop: 3, includeFontPadding: false },
    ring: { width: 22, height: 22, borderRadius: 11, borderWidth: 2 },
    ringDone: {
        width: 22, height: 22, borderRadius: 11, backgroundColor: C.done,
        alignItems: "center", justifyContent: "center",
    },
    group: { fontSize: F.meta, color: C.dim, paddingHorizontal: S.gutter, paddingTop: 16, paddingBottom: 6 },
    doneRow: {
        flexDirection: "row", alignItems: "center", gap: 10,
        paddingHorizontal: S.gutter, paddingVertical: 16,
    },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", paddingBottom: 60, gap: 10 },
    emptyArt: { width: 96, height: 96, alignItems: "center", justifyContent: "center" },
    emptyCircle: {
        width: 92, height: 92, borderRadius: 46, borderWidth: 2, borderColor: C.artLine,
        alignItems: "center", justifyContent: "center",
    },
    emptyTitle: { fontSize: F.empty, color: C.text, fontWeight: "600" },
    emptyHint: { fontSize: F.body, color: C.dim },
    emptyBtn: {
        marginTop: 8, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 20, borderWidth: 1,
        borderColor: C.brand,
    },
});

export { Icon };
export type { IconProps };

/* ── Top bar ──────────────────────────────────────────────────────────── */

export function TopBar({ title, onMenu, onBack, right }: {
    title: string;
    /** ☰: open lists (pass only when needed) */
    onMenu?: () => void;
    /** ←: go back one level (used inside a list) */
    onBack?: () => void;
    right?: ReactNode;
}) {
    return (
        <View style={s.top}>
            {onBack ? (
                <IconBtn testID="topbar-back" label="返回" onPress={onBack}>
                    {Icon.back({ size: 22, color: C.text })}
                </IconBtn>
            ) : onMenu ? (
                <IconBtn testID="topbar-menu" label="打开清单" onPress={onMenu}>
                    {Icon.menu({ size: 22, color: C.text })}
                </IconBtn>
            ) : (
                <View style={{ width: S.touch }} />
            )}
            {/* Brand-red title + large type — hierarchy per design language */}
            <Text testID="topbar-title" style={s.topTitle} numberOfLines={1}>{title}</Text>
            <View style={s.topRight}>{right}</View>
        </View>
    );
}

export function IconBtn({ children, onPress, label, testID }: {
    children: ReactNode; onPress: () => void; label?: string; testID?: string;
}) {
    return (
        <Pressable
            testID={testID}
            onPress={onPress}
            accessibilityLabel={label}
            style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.5 }]}
        >
            {children}
        </Pressable>
    );
}

/* ── Outlined pill (quick attribute button) ────────────────────────────── */

export function Pill({ icon, label, active, onPress, testID }: {
    icon?: ReactNode; label: string; active?: boolean; onPress: () => void; testID?: string;
}) {
    const color = active ? C.brand : C.dim;
    return (
        <Pressable
            testID={testID}
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => [
                s.pill,
                { borderColor: active ? C.brand : C.line, backgroundColor: active ? C.brandSoft : "transparent" },
                pressed && { opacity: 0.6 },
            ]}
        >
            {icon}
            <Text style={{ color, fontSize: F.chip, includeFontPadding: false }}>{label}</Text>
        </Pressable>
    );
}

/* ── Task row ─────────────────────────────────────────────────────────── */

/** Right-side attributes: date in green (brand red when overdue), other small gray icons */
function Attrs({ task, today }: { task: ViewTask; today: string }) {
    const due = formatDue(task, today);
    return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            {task.hasReminder ? Icon.bell({ size: 14, color: C.dim }) : null}
            {task.repeat ? Icon.repeat({ size: 14, color: C.dim }) : null}
            {due ? (
                <Text style={{ fontSize: F.meta, color: task.overdue ? C.brand : C.date }}>{due}</Text>
            ) : null}
        </View>
    );
}

/**
 * Task row.
 *
 * `testID` uses a **fixed prefix + task id** (`task-toggle-<id>` / `task-open-<id>`):
 * end-to-end tests find the row by title then tap its ring or title area,
 * and row index shifts with data order (today / tomorrow / overdue groups); id is stable.
 */
export function TaskRow({ task, today, onToggle, onOpen }: {
    task: ViewTask; today: string;
    /**
     * Pass back the **whole task**, not just the id.
     *
     * Calendar and list each have their own snapshot; looking up in the "current list" returns undefined
     * (observed on device: tapping the box in calendar did nothing because that task's date wasn't on the Today screen).
     */
    onToggle: (task: ViewTask) => void;
    onOpen: (id: string) => void;
}) {
    const done = !!task.done;
    const ring = C.pri[task.priority] ?? C.faint;

    const meta = [
        task.list ? `@${task.list}` : "",
        ...(task.tags ?? []).slice(0, 2).map(t => `#${t}`),
    ].filter(Boolean);

    return (
        <View style={s.row}>
            {/* Ring: visual 22, hit area 44 (shape color = priority color) */}
            <Pressable
                testID={`task-toggle-${task.id}`}
                accessibilityLabel={done ? "取消完成" : "完成"}
                onPress={() => onToggle(task)}
                style={{ width: S.touch, height: S.touch, alignItems: "center", justifyContent: "center" }}
            >
                {done ? (
                    <View style={s.ringDone}>{Icon.check({ size: 13, color: C.onBrand })}</View>
                ) : (
                    <View style={[s.ring, { borderColor: ring }]} />
                )}
            </Pressable>

            {/* Title area: tap opens detail (separate from tapping the ring) */}
            <Pressable testID={`task-open-${task.id}`} onPress={() => onOpen(task.id)} style={s.rowMain}>
                <Text
                    numberOfLines={1}
                    style={[s.rowTitle, done && { color: C.done, textDecorationLine: "line-through" }]}
                >
                    {task.title || "无标题"}
                </Text>
                {meta.length > 0 ? (
                    <Text numberOfLines={1} style={s.rowMeta}>{meta.join("  ")}</Text>
                ) : null}
            </Pressable>

            <Attrs task={task} today={today} />
        </View>
    );
}

export function GroupHeader({ text, tone }: { text: string; tone?: "overdue" }) {
    return (
        <Text style={[s.group, tone === "overdue" && { color: C.brand }]}>{text}</Text>
    );
}

/** "Completed N" entry row */
export function DoneRow({ count, onPress }: { count: number; onPress: () => void }) {
    return (
        <Pressable testID="done-row" onPress={onPress} style={({ pressed }) => [s.doneRow, pressed && { opacity: 0.6 }]}>
            {Icon.check({ size: 16, color: C.dim })}
            <Text style={{ flex: 1, color: C.dim, fontSize: F.body }}>已完成 {count}</Text>
            {Icon.chevron({ size: 16, color: C.dim })}
        </Pressable>
    );
}

/* ── Empty state: line-art illustration (not a gray box) ─────────────────── */

export function EmptyState({ title, hint, actionLabel, onAction }: {
    title: string; hint?: string; actionLabel?: string; onAction?: () => void;
}) {
    return (
        <View style={s.empty}>
            {/* Just one outlined circle — there used to be a hollow brand-red dot top-right with no meaning,
                purely "to put some brand color somewhere". Design language §1 rule 4: color carries semantics, not decoration. */}
            <View style={s.emptyArt}>
                <View style={s.emptyCircle}>{Icon.check({ size: 44, color: C.artInk })}</View>
            </View>
            <Text style={s.emptyTitle}>{title}</Text>
            {hint ? <Text style={s.emptyHint}>{hint}</Text> : null}
            {actionLabel && onAction ? (
                <Pressable
                    onPress={onAction}
                    style={({ pressed }) => [s.emptyBtn, pressed && { opacity: 0.6 }]}
                >
                    <Text style={{ color: C.brand, fontSize: F.body }}>{actionLabel}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

export function Skeleton() {
    return (
        <View style={{ padding: S.gutter, gap: 14 }}>
            {[0, 1, 2, 3, 4].map(i => (
                <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                    <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: C.hover }} />
                    <View style={{ height: 15, borderRadius: 4, backgroundColor: C.hover, flex: 1 - i * 0.12 }} />
                </View>
            ))}
        </View>
    );
}
