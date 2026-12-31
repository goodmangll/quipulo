import type { Priority } from "@quipulo/core/model/priority";
import type { PickOption } from "@quipulo/ui/mobile/pickers";
import type { ViewHost } from "@quipulo/ui/views/host";
import { ATTR } from "@quipulo/core/model/attrs";
import { today as todayOf } from "@quipulo/core/model/date";
import { parsePriority } from "@quipulo/core/model/priority";
import { describeRule, parseRule } from "@quipulo/core/model/repeat";
import { hasText, optimisticAppend, PENDING_PREFIX, readBackUntil } from "@quipulo/ui/app/notes";
import {
    dueOptions, listOptions, priorityOptions, repeatOptions,
} from "@quipulo/ui/mobile/pickers";
import { C, F, S } from "@quipulo/ui/mobile/theme";
import { toggleTodo } from "@quipulo/ui/views/bodyTypes";
import { INBOX_TITLE } from "@quipulo/ui/views/model";
/**
 * Detail: **bottom sheet** (option B).
 *
 * Why not full screen:
 *   P0 is "capture → see today → check off"; **the list is home turf**. A full-screen detail takes users away from the list
 *   and they have to re-orient on return. Sheet dismissal costs one downward swipe with context intact.
 *   TickTick uses this shape (user screenshots 4/5).
 *
 * Four pain points this version fixes (all in the old full-screen detail):
 *   ① A row of large outlined pills: same visual weight as the title and **looks unclickable** → clickable rows with icon + current value
 *   ② Tapping Repeat/List only toasted "moving here next" → now **real pickers**
 *   ③ Tapping subtasks did nothing → now editable and deletable
 *   ④ A huge red Complete button at bottom stole focus → complete = tap the circle left of title, same as the list
 *
 * All picker **values** come from `@quipulo/ui/mobile/pickers` (tested there, no duplicate algorithms).
 * This file only decides how it looks and where a picked value goes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator, Animated, Dimensions, KeyboardAvoidingView, Modal, PanResponder, Platform,
    Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BodyFlow } from "./bodyFlow";
import { NoteBody } from "./noteBody";
import { Icon } from "./ui";

/* ── Styles ──────────────────────────────────────────────────────────────
 * Placed at the **top** of the file (not after components): referencing it inside components is use-before-define.
 * Although safe at runtime (component render happens after module init), `ts/no-use-before-define`
 * catches it via TDZ rules — raising the constant beats disabling the rule.
 */
/** Height used by the sheet: defined before styles (styles references it) */
const SCREEN_H = Dimensions.get("window").height;
/** Half-screen top edge sits at 38% of screen height — lower would hide most attributes */
const HALF_AT = Math.round(SCREEN_H * 0.38);

const styles = StyleSheet.create({
    overlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "flex-end" },
    sheet: {
        height: SCREEN_H, backgroundColor: C.bg,
        borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: "hidden",
    },
    grabArea: { paddingTop: 8, paddingBottom: 4, alignItems: "center" },
    grabber: { width: 40, height: 4, borderRadius: 2, backgroundColor: C.line },
    topBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, minHeight: 44 },
    leftPick: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 6, maxWidth: "62%" },
    listName: { fontSize: F.body, fontWeight: "600" },
    iconBtn: { width: S.touch, height: 40, alignItems: "center", justifyContent: "center" },
    headRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: S.gutter, gap: 10 },
    circleHit: { paddingVertical: 6, paddingRight: 2 },
    circle: {
        width: 25, height: 25, borderRadius: 13, borderWidth: 2,
        alignItems: "center", justifyContent: "center",
    },
    dueHit: { paddingVertical: 6 },
    dueText: { fontSize: F.body, fontWeight: "500" },
    title: { fontSize: F.title, fontWeight: "700", color: C.text, paddingHorizontal: S.gutter, paddingTop: 8, paddingBottom: 10 },
    card: { backgroundColor: C.bg, marginTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
    cardTitle: { fontSize: F.meta, color: C.dim, paddingHorizontal: S.gutter, paddingTop: 12, paddingBottom: 6 },
    row: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: S.gutter, minHeight: 46 },
    rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
    rowLabel: { fontSize: F.body, color: C.text },
    rowValue: { flex: 1, textAlign: "right", fontSize: F.body },
    subRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: S.gutter, paddingVertical: 9 },
    subCircle: { width: 17, height: 17, borderRadius: 9, borderWidth: 1.5, borderColor: C.faint },
    subText: { flex: 1, fontSize: F.body, color: C.text },
    subInput: { fontSize: F.body, color: C.text, paddingHorizontal: S.gutter, paddingVertical: 10 },
    notePara: { fontSize: F.body, color: C.text, lineHeight: 23, paddingHorizontal: S.gutter, paddingVertical: 4 },
    addNote: { paddingHorizontal: S.gutter, paddingVertical: 11 },
    pickBox: { backgroundColor: C.bg, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 8 },
    pickTitle: { fontSize: F.meta, color: C.dim, paddingHorizontal: S.gutter, paddingVertical: 8 },
    pickRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: S.gutter, minHeight: 48 },
    pickLabel: { flex: 1, fontSize: F.row, color: C.text },
    pickHint: { fontSize: F.meta, color: C.dim },
});

type Toast = (m: string, undo?: () => void) => void;

/* ══ Shared: bottom picker ═════════════════════════════════════════════════ */

/**
 * A list of options. **Closes on tap**, no confirm button — pressing OK to pick a date is redundant.
 * `value === null` means clear; callers delete the attribute accordingly.
 */
function PickSheet<T>({ title, options, onPick, onClose }: {
    title: string;
    options: PickOption<T>[];
    onPick: (o: PickOption<T>) => void;
    onClose: () => void;
}) {
    const insets = useSafeAreaInsets();
    return (
        <View style={styles.overlay} pointerEvents="box-none">
            <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.scrim }]} onPress={onClose} />
            <View style={[styles.pickBox, { paddingBottom: insets.bottom + 8 }]}>
                <Text style={styles.pickTitle}>{title}</Text>
                <ScrollView style={{ maxHeight: SCREEN_H * 0.5 }}>
                    {options.map(o => (
                        <Pressable
                            key={o.id}
                            disabled={o.disabled}
                            onPress={() => onPick(o)}
                            style={({ pressed }) => [
                                styles.pickRow,
                                pressed && !o.disabled ? { backgroundColor: C.hover } : null,
                            ]}
                        >
                            <Text style={[
                                styles.pickLabel,
                                o.current ? { color: C.brand, fontWeight: "600" } : null,
                                o.disabled ? { color: C.faint } : null,
                            ]}>{o.label}</Text>
                            {o.hint ? <Text style={styles.pickHint}>{o.hint}</Text> : null}
                            {o.current ? Icon.check({ size: 18, color: C.brand }) : null}
                        </Pressable>
                    ))}
                </ScrollView>
            </View>
        </View>
    );
}

/* ══ Shared: action menu (⋮) ═══════════════════════════════════════════════ */

function ActionSheet({ actions, onClose }: {
    actions: { label: string; danger?: boolean; run: () => void; testID?: string }[];
    onClose: () => void;
}) {
    const insets = useSafeAreaInsets();
    return (
        <View testID="action-sheet" style={styles.overlay}>
            <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.scrim }]} onPress={onClose} />
            <View style={[styles.pickBox, { paddingBottom: insets.bottom + 8 }]}>
                {actions.map(a => (
                    <Pressable key={a.label} onPress={a.run} testID={a.testID}
                        style={({ pressed }) => [styles.pickRow, pressed ? { backgroundColor: C.hover } : null]}>
                        <Text style={[styles.pickLabel, a.danger ? { color: C.danger } : null]}>{a.label}</Text>
                    </Pressable>
                ))}
            </View>
        </View>
    );
}

/* ══ Shared: one attribute row ═════════════════════════════════════════════ */

function Row({ icon, label, value, placeholder, color, onPress, last, testID }: {
    icon: React.ReactNode;
    label: string;
    value?: string;
    placeholder?: string;
    color?: string;
    onPress: () => void;
    last?: boolean;
    /** For E2E tests (RN testID maps to resource-id on Android) */
    testID?: string;
}) {
    const has = !!value;
    return (
        <Pressable testID={testID} onPress={onPress}
            style={({ pressed }) => [styles.row, !last && styles.rowLine, pressed && { backgroundColor: C.hover }]}>
            <View style={{ width: 26, alignItems: "center" }}>{icon}</View>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={[styles.rowValue, { color: has ? (color ?? C.text) : C.faint }]} numberOfLines={1}>
                {has ? value : (placeholder ?? "未设置")}
            </Text>
            {Icon.chevron({ size: 16, color: C.faint })}
        </Pressable>
    );
}

/* ══ Note editor (minimal full screen, like Microsoft To Do's notes) ════════ */

function NoteEditor({ initial, assets, onOpenBlock, onToggleTodo, onDone, onClose }: {
    initial: { id: string; text: string }[];
    /** For images; null when not connected */
    assets: { baseUrl: string; token: string } | null;
    /** Attachment row "Open in SiYuan" — component lacks host/id, so callers inject */
    onOpenBlock: () => void;
    /** Todo toggle write-back — injected by caller too (component doesn't touch host) */
    onToggleTodo: (blockId: string, markdown: string) => void;
    onDone: (text: string) => Promise<void>;
    onClose: () => void;
}) {
    const insets = useSafeAreaInsets();
    const [text, setText] = useState("");
    const [busy, setBusy] = useState(false);
    const ref = useRef<TextInput>(null);
    useEffect(() => { const t = setTimeout(() => ref.current?.focus(), 250); return () => clearTimeout(t); }, []);

    /** busy wraps only the write — RN onPress expects void, so call sites discard with void */
    const submit = async (): Promise<void> => {
        setBusy(true);
        await onDone(text);
        setBusy(false);
        onClose();
    };

    return (
        <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
            <View testID="note-editor" style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
                <View style={styles.topBar}>
                    <Pressable onPress={onClose} testID="note-close" style={styles.iconBtn}>{Icon.close({ size: 20, color: C.dim })}</Pressable>
                    <View style={{ flex: 1 }} />
                    <Pressable
                        disabled={busy || !text.trim()}
                        onPress={() => void submit()}
                        testID="note-done"
                        style={styles.iconBtn}
                    >
                        <Text style={{ color: text.trim() ? C.brand : C.faint, fontSize: F.body, fontWeight: "600" }}>
                            {busy ? "保存中" : "添加"}
                        </Text>
                    </Pressable>
                </View>

                <ScrollView contentContainerStyle={{ padding: S.gutter }} keyboardShouldPersistTaps="handled">
                    {initial.map(p => (
                        <NoteBody
                            key={p.id}
                            id={p.id}
                            text={p.text}
                            assets={assets}
                            onOpenBlock={onOpenBlock}
                            onToggleTodo={onToggleTodo}
                        />
                    ))}
                    <TextInput
                        ref={ref}
                        value={text}
                        onChangeText={setText}
                        multiline
                        testID="note-input"
                        placeholder="写点什么…"
                        placeholderTextColor={C.faint}
                        style={[styles.notePara, { minHeight: 80 }]}
                    />
                </ScrollView>
            </View>
        </Modal>
    );
}

/* ══ Main component ════════════════════════════════════════════════════════ */

export function TaskSheet({ host, id, title: initialTitle, lists, assets, onClose, onChanged, onRename, toast }: {
    host: ViewHost;
    id: string;
    title: string;
    lists: string[];
    /** For images (asset URLs require token; null when not connected) */
    assets: { baseUrl: string; token: string } | null;
    onClose: () => void;
    onChanged: () => void;
    /** Rename — host handles optimistic update (see `onRename` in App.tsx) */
    onRename: (id: string, title: string) => void;
    toast: Toast;
}) {
    const insets = useSafeAreaInsets();
    const [attrs, setAttrs] = useState<Record<string, string>>({});
    const [subs, setSubs] = useState<{ id: string; title: string }[]>([]);
    const [body, setBody] = useState<{ id: string; text: string }[]>([]);
    const [title, setTitle] = useState(initialTitle);
    const [newSub, setNewSub] = useState("");
    const [busy, setBusy] = useState(true);
    /** Which picker is open: null | due | pri | list | repeat */
    const [picking, setPicking] = useState<null | "due" | "pri" | "list" | "repeat">(null);
    const [menu, setMenu] = useState(false);
    const [note, setNote] = useState(false);
    /** Body editor (edit/delete/move/insert image) — separate path from the old append-only modal */
    const [editingBody, setEditingBody] = useState(false);
    /** Dragged up to full screen (determines where the sheet top stops) */
    const [full, setFull] = useState(false);

    /**
     * Last committed title — for dirty checking, avoiding a rename request on every blur.
     *
     * Can't use prop `initialTitle`: it comes from the parent's list snapshot and never updates after rename,
     * using it as baseline degrades to "always considered changed".
     */
    const savedTitleRef = useRef(initialTitle);

    /**
     * Commit title — on blur **and unmount**.
     *
     * Why not rely on `onBlur` alone: on phone, "edit title then press back / swipe down to close" is much more
     * common than "tap elsewhere", and both unmount this component; `onBlur` isn't guaranteed on unmount.
     * Measured on device: edit title then press back, title wasn't saved, **nothing visible shown**.
     *
     * Empty title = no commit: SiYuan's `renameDocByID` with empty title makes the document title empty —
     * dirty data in the user's workspace with no visible sign. Express clearing title by deleting the task.
     */
    const commitTitle = useCallback(() => {
        const next = title.trim();
        if (!next || next === savedTitleRef.current) { return; }
        savedTitleRef.current = next;
        toast("已改名");
        onRename(id, next);
    }, [onRename, id, title, toast]);

    /**
     * Unmount fallback — commit once more when closing the sheet.
     *
     * Stabilize the callback in a ref: the unmount effect must have empty deps (run only on unmount),
     * otherwise every `title` change would be treated as an unmount.
     */
    const commitRef = useRef(commitTitle);
    useEffect(() => { commitRef.current = commitTitle; }, [commitTitle]);
    useEffect(() => () => { commitRef.current(); }, []);

    /* ── Sheet drag: swipe down to close, drag up to full screen ───────────── */
    const y = useRef(new Animated.Value(HALF_AT)).current;
    const yNowRef = useRef(HALF_AT);
    useEffect(() => {
        const sub = y.addListener(({ value }) => { yNowRef.current = value; });
        return () => y.removeListener(sub);
    }, [y]);

    const settle = useCallback((to: number, then?: () => void) => {
        Animated.spring(y, { toValue: to, useNativeDriver: true, damping: 26, stiffness: 260, mass: 0.9 })
            .start(({ finished }) => { if (finished) then?.(); });
    }, [y]);

    useEffect(() => { settle(full ? 0 : HALF_AT); }, [full, settle]);

    /**
     * "Today / Tomorrow / Next week" options are relative: refresh current time each time the **picker opens**.
     * Can't call `new Date()` during render (components must be pure), so timestamp is taken here and refreshed on open.
     */
    const [pickerNow, setPickerNow] = useState(() => new Date());
    const openPicker = (which: NonNullable<typeof picking>): void => {
        setPickerNow(new Date());
        setPicking(which);
    };

    const pan = useMemo(() => PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 6,
        onPanResponderMove: (_e, g) => {
            const next = (full ? 0 : HALF_AT) + g.dy;
            y.setValue(Math.max(0, Math.min(SCREEN_H, next)));
        },
        onPanResponderRelease: (_e, g) => {
            // Swipe down > 1/4 screen = close; drag up > 1/5 screen = full screen; otherwise snap back
            if (g.dy > SCREEN_H * 0.25) { settle(SCREEN_H, onClose); return; }
            if (g.dy < -SCREEN_H * 0.2) { setFull(true); return; }
            setFull((f) => { settle(f ? 0 : HALF_AT); return f; });
        },
    }), [full, settle, onClose, y]);

    /**
     * Content-area gesture: **when not full screen, dragging up on content expands the sheet to full screen**.
     *
     * Why required: the sheet opens at 38% height and "pull up" only hung on the grabber strip.
     * With a long body (especially images) the lower part stays off-screen with **no way to reach it** —
     * user's words: "can't pull down with images, can't tap into the body".
     *
     * `!full` is the key condition: once full screen the gesture must go back to ScrollView for scrolling,
     * otherwise PanResponder eats every scroll (feels like "can't scroll").
     */
    const growPan = useMemo(() => PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => !full && g.dy < -6,
        onPanResponderMove: (_e, g) => {
            y.setValue(Math.max(0, Math.min(SCREEN_H, HALF_AT + g.dy)));
        },
        onPanResponderRelease: (_e, g) => {
            if (g.dy < -SCREEN_H * 0.12) { setFull(true); return; }
            settle(full ? 0 : HALF_AT);
        },
    }), [full, settle, y]);

    /* ── Fetching ────────────────────────────────────────────────────── */
    const reload = useMemo(() => async () => {
        const [a, s, b] = await Promise.all([host.attrsOf(id), host.childTasks(id), host.body(id)]);
        setAttrs(a); setSubs(s); setBody(b); setBusy(false);
    }, [host, id]);
    useEffect(() => { void reload(); }, [reload]);

    /** Shared after attribute writes: refetch + notify list to refresh */
    const afterWrite = useCallback(async (msg?: string) => {
        setPicking(null);
        return reload().then(() => { onChanged(); if (msg) { toast(msg); } });
    }, [reload, onChanged, toast]);

    const due = attrs[ATTR.due] ?? "";
    const pri = parsePriority(attrs[ATTR.pri]);
    const repeat = attrs[ATTR.repeat] ?? "";
    const list = attrs[ATTR.list] ?? "";
    const done = !!attrs[ATTR.done];
    const todayStr = host.today();
    const overdue = !!due && !done && due.slice(0, 8) < todayStr;

    /** Anchor date: repeat rules use it to know weekday/day-of-month. Use due date if present, else today */
    const anchor = useMemo(() => {
        const d = due ? new Date(Number(due.slice(0, 4)), Number(due.slice(4, 6)) - 1, Number(due.slice(6, 8))) : todayOf();
        return Number.isNaN(d.getTime()) ? todayOf() : d;
    }, [due]);

    const dueText = due
        ? (due.length > 8 ? `${due.slice(4, 6)}-${due.slice(6, 8)} ${due.slice(8, 10)}:${due.slice(10, 12)}` : `${due.slice(4, 6)}-${due.slice(6, 8)}`)
        : "";
    const repeatText = repeat ? describeRuleSafe(repeat) : "";

    /* ── Four attribute write actions ──────────────────────────────────── */
    const writeDue = async (v: string | null) => host.setDue(id, v).then(async () => afterWrite(v ? "已设置日期" : "已清除日期"));
    const writePri = async (v: Priority | null) => host.setPriority(id, v ?? "none").then(async () => afterWrite());
    const writeList = async (v: string | null) => host.setList(id, v ?? "").then(async () => afterWrite(v ? `已归到「${v}」` : "已移出清单"));
    const writeRepeat = async (v: string | null) => host.setRepeat(id, v).then(async () => afterWrite(v ? "已设置重复" : "已清除重复"));

    if (busy) {
        return (
            <View style={styles.overlay}>
                <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.scrim }]} onPress={onClose} />
                <Animated.View style={[styles.sheet, { paddingBottom: insets.bottom, transform: [{ translateY: y }] }]}>
                    <ActivityIndicator style={{ marginTop: 60 }} color={C.brand} />
                </Animated.View>
            </View>
        );
    }

    return (
        <View testID="detail-sheet" style={styles.overlay}>
            <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.scrim }]} onPress={onClose} />
            <Animated.View style={[styles.sheet, { transform: [{ translateY: y }] }]}>
                <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
                    {/* Grabber: drag here to pull down close / drag up full screen */}
                    {/* ★ testID is what lets automation reach it: Maestro swipe must land in this area,
                        guessing "what percent of screen the grabber is" by coordinates drifts with device/font. */}
                    <View {...pan.panHandlers} testID="detail-grab" style={styles.grabArea}>
                        <View style={styles.grabber} />
                    </View>

                    {/* Top bar: list / priority flag / more */}
                    <View style={styles.topBar}>
                        <Pressable testID="detail-list" onPress={() => openPicker("list")} style={styles.leftPick}>
                            {Icon.tag({ size: 17, color: list ? C.brand : C.dim })}
                            <Text style={[styles.listName, { color: list ? C.brand : C.dim }]} numberOfLines={1}>
                                {list || INBOX_TITLE}
                            </Text>
                            {Icon.chevronDown({ size: 14, color: list ? C.brand : C.dim })}
                        </Pressable>
                        <Pressable testID="detail-pri" accessibilityLabel="优先级" onPress={() => openPicker("pri")} style={styles.iconBtn}>
                            {Icon.flag({ size: 19, color: pri === "none" ? C.dim : (C.pri[pri] ?? C.dim) })}
                        </Pressable>
                        <Pressable testID="detail-more" accessibilityLabel="更多" onPress={() => setMenu(true)} style={styles.iconBtn}>
                            {Icon.more({ size: 20, color: C.dim })}
                        </Pressable>
                    </View>

                    <ScrollView
                        {...growPan.panHandlers}
                        scrollEnabled={full}
                        contentContainerStyle={{ paddingBottom: (full ? insets.bottom : 0) + 28 }}
                        keyboardShouldPersistTaps="handled"
                    >
                        {/* Done circle + date */}
                        <View style={styles.headRow}>
                            <Pressable
                                testID="detail-done"
                                onPress={() => { void host.toggleDone(id).then(() => { void reload(); onChanged(); toast(done ? "已取消完成" : "已完成"); }); }}
                                style={styles.circleHit}
                            >
                                <View style={[styles.circle, { borderColor: pri === "none" ? C.faint : (C.pri[pri] ?? C.faint) }]}>
                                    {done ? Icon.check({ size: 15, color: C.done }) : null}
                                </View>
                            </Pressable>
                            <Pressable onPress={() => openPicker("due")} style={styles.dueHit}>
                                <Text style={[
                                    styles.dueText,
                                    overdue ? { color: C.danger, fontWeight: "600" }
                                        : due ? { color: C.date } : { color: C.faint },
                                ]}>
                                    {dueText || "添加截止日期"}
                                </Text>
                            </Pressable>
                            <View style={{ flex: 1 }} />
                        </View>

                        {/* Title (editable) */}
                        <TextInput
                            testID="detail-title"
                            value={title}
                            placeholder="无标题"
                            placeholderTextColor={C.faint}
                            multiline
                            onChangeText={setTitle}
                            onBlur={commitTitle}
                            style={styles.title}
                        />

                        {/* Attributes: clickable rows with icon + current value (no more row of big pills) */}
                        <View style={styles.card}>
                            <Row
                                testID="detail-remind"
                                icon={Icon.bell({ size: 18, color: C.dim })}
                                label="提醒我"
                                value={attrs[ATTR.remind] ? attrs[ATTR.remind].replace("T", " ").slice(4) : ""}
                                placeholder="未设置"
                                onPress={() => toast("提醒的设置在插件里改（下一步搬过来）")}
                            />
                            <Row
                                testID="detail-due"
                                icon={Icon.calendar({ size: 18, color: due ? C.date : C.dim })}
                                label="截止日期"
                                value={dueText}
                                color={overdue ? C.danger : C.date}
                                onPress={() => openPicker("due")}
                            />
                            <Row
                                testID="detail-repeat"
                                icon={Icon.repeat({ size: 18, color: repeat ? C.brand : C.dim })}
                                label="重复"
                                value={repeat ? repeatText : ""}
                                color={C.brand}
                                onPress={() => openPicker("repeat")}
                                last
                            />
                        </View>

                        {/* Subtasks */}
                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>子任务</Text>
                            {subs.map(x => (
                                <Pressable key={x.id} style={styles.subRow}
                                    onPress={() => toast("子任务详情下一步搬过来")}>
                                    <View style={styles.subCircle} />
                                    <Text style={styles.subText} numberOfLines={1}>{x.title}</Text>
                                    <Pressable hitSlop={10} testID={`sub-del-${x.id}`}
                                        onPress={() => { void host.detach(x.id).then(() => { void reload(); onChanged(); toast("已移除子任务"); }); }}
                                        style={{ padding: 6 }}>
                                        {Icon.close({ size: 15, color: C.faint })}
                                    </Pressable>
                                </Pressable>
                            ))}
                            <TextInput
                                value={newSub}
                                onChangeText={setNewSub}
                                testID="sub-input"
                                placeholder="+ 添加子任务"
                                placeholderTextColor={C.faint}
                                returnKeyType="done"
                                onSubmitEditing={() => {
                                    const t = newSub.trim();
                                    if (!t) { return; }
                                    setNewSub("");
                                    void host.addSubTask(id, { title: t, due: null }).then(() => { void reload(); onChanged(); });
                                }}
                                style={styles.subInput}
                            />
                        </View>

                        {/* Notes */}
                        <View style={styles.card}>
                            <Text style={styles.cardTitle}>备注</Text>
                            {body.length === 0 && !editingBody
                                ? (
                                        <Pressable onPress={() => setEditingBody(true)} testID="detail-note" style={styles.addNote}>
                                            <Text style={{ color: C.dim, fontSize: F.body }}>写正文…</Text>
                                        </Pressable>
                                    )
                                : (
                                        <>
                                            {/* ★ The preview itself is tappable into the editor — entry no longer depends on scrolling to bottom */}
                                            <Pressable onPress={() => setEditingBody(true)} testID="detail-note-preview">
                                                {body.map(p => (
                                                    <NoteBody
                                                        key={p.id}
                                                        id={p.id}
                                                        text={p.text}
                                                        assets={assets}
                                                        onOpenBlock={() => host.openBlock(id)}
                                                        onToggleTodo={(blockId, md) => void host.updateBody(blockId, toggleTodo(md))}
                                                    />
                                                ))}
                                            </Pressable>
                                            {/* Entry is a **tap** (not a swipe) — easy to hit and stable for device tests */}
                                            <Pressable onPress={() => setEditingBody(true)} testID="detail-note" style={styles.addNote}>
                                                <Text style={{ color: C.brand, fontSize: F.body, fontWeight: "600" }}>编辑正文</Text>
                                                <Text style={{ color: C.dim, fontSize: F.meta }}>可改 · 可删 · 可调顺序 · 可加图片与附件</Text>
                                            </Pressable>
                                        </>
                                    )}
                        </View>
                    </ScrollView>
                </KeyboardAvoidingView>
            </Animated.View>

            {picking === "due" && (
                <PickSheet title="截止日期" options={dueOptions(due || null, pickerNow)}
                    onPick={o => void writeDue(o.value)} onClose={() => setPicking(null)} />
            )}
            {picking === "pri" && (
                <PickSheet title="优先级" options={priorityOptions(pri)}
                    onPick={o => void writePri(o.value)} onClose={() => setPicking(null)} />
            )}
            {picking === "list" && (
                <PickSheet title="清单" options={listOptions(list || null, lists)}
                    onPick={o => void writeList(o.value)} onClose={() => setPicking(null)} />
            )}
            {picking === "repeat" && (
                <PickSheet title="重复" options={repeatOptions(repeat || null, anchor)}
                    onPick={o => void writeRepeat(o.value)} onClose={() => setPicking(null)} />
            )}
            {menu && (
                <ActionSheet
                    onClose={() => setMenu(false)}
                    actions={[
                        { label: "在思源里打开", testID: "detail-menu-open", run: () => { setMenu(false); host.openBlock(id); } },
                        {
                            label: "删除任务", danger: true, testID: "detail-menu-delete", run: () => {
                                setMenu(false);
                                void host.removeTask(id).then(() => { onChanged(); onClose(); toast("已删除（进思源回收站）"); });
                            },
                        },
                    ]}
                />
            )}
            {editingBody && (
                <BodyFlow
                    host={host}
                    taskId={id}
                    initial={body}
                    // Pass as-is: editor handles "not ready", doesn't build doomed image URLs from empty baseUrl
                    assets={assets}
                    onClose={() => { setEditingBody(false); void reload(); onChanged(); }}
                    onChanged={onChanged}
                    toast={toast}
                />
            )}

            {note && (
                <NoteEditor
                    initial={body}
                    assets={assets}
                    onOpenBlock={() => host.openBlock(id)}
                    onToggleTodo={(blockId, md) => void host.updateBody(blockId, toggleTodo(md))}
                    onClose={() => setNote(false)}
                    onDone={async (text) => {
                        const t = (text ?? "").trim();
                        if (!t) {
                            return;
                        }
                        // ★ ① Visible immediately: kernel SQL indexing takes 2.5–4s to see writes (measured),
                        //   and this used to "write then read back once" → users saw "added but still empty".
                        setBody(b => optimisticAppend(b, t, `${PENDING_PREFIX}${Date.now()}`));

                        // ★ ② Write to kernel: don't swallow failure, tell the user (offline retry queue is a later block)
                        let writeOk = true;
                        try {
                            await host.appendBody(id, t);
                        } catch {
                            writeOk = false;
                            toast("已记在本机，但没同步到思源 —— 联网后请重开这条任务确认");
                        }

                        // ★ ③ Converge with bounded read-back: once remote index catches up replace the temp item;
                        //   on timeout **keep** the optimistic item — better to over-show than lose
                        if (writeOk) {
                            const r = await readBackUntil(async () => host.body(id), b => hasText(b, t), { timeoutMs: 8000, intervalMs: 800 });
                            if (r.ok && r.value) {
                                setBody(r.value);
                            }
                        }
                        onChanged();
                    }}
                />
            )}
        </View>
    );
}

/** Rule string → Chinese. On parse failure show raw string, don't swallow (otherwise users can't tell what's set) */
function describeRuleSafe(raw: string): string {
    const r = parseRule(raw);
    return r ? describeRule(r) : raw;
}
