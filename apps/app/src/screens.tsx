import type { NewTask } from "@quipulo/core/model/newTask";
import type { Priority } from "@quipulo/core/model/priority";
import type { Conn } from "@quipulo/ui/app/session";
import type { ViewHost, ViewId } from "@quipulo/ui/views/host";
import { addDaysStr } from "@quipulo/core/model/date";
import { parseQuickAdd } from "@quipulo/core/model/quickAdd";
import { normalizeBaseUrl, ping } from "@quipulo/ui/app/session";
import { C, F, S, VIEW_COLOR } from "@quipulo/ui/mobile/theme";
/**
 * Three screens: connect · new-task sheet · detail.
 *
 *   · Connect: reports three error classes separately (unreachable / invalid token / version too old), matching `ping()`
 *   · New: **renders `parseQuickAdd` results as chips** (light red bg + brand text); Enter keeps capturing
 *   · Detail: title / attribute chips / subtasks / body / complete·delete
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
    Text, TextInput, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, Pill } from "./ui";

/* ── Styles ──────────────────────────────────────────────────────────────
 * Placed at the **top** of the file (not after components): referencing it inside components is use-before-define.
 * Although safe at runtime (component render happens after module init), `ts/no-use-before-define`
 * catches it via TDZ rules — raising the constant beats disabling the rule.
 */
const cs = StyleSheet.create({
    page: { padding: 20, gap: 10 },
    title: { fontSize: F.display, fontWeight: "700", color: C.brand, marginBottom: 2 },
    lead: { fontSize: F.body, lineHeight: 21, color: C.dim, marginBottom: 8 },
    label: { fontSize: F.meta, color: C.dim, marginTop: 6 },
    input: {
        /**
         * Flattened: **no outline, just a very light fill**.
         *
         * Outlined inputs are form vocabulary; a flat input area is a fill (borderless),
         * separated from canvas by background and whitespace. In flat design, "borders" are the most abused thing.
         */
        borderRadius: S.radius, paddingHorizontal: 12,
        paddingVertical: 11, fontSize: F.body, color: C.text, backgroundColor: C.bgSide,
    },
    err: { color: C.brand, fontSize: F.meta, lineHeight: 19, marginTop: 4 },
    btn: {
        marginTop: 14, backgroundColor: C.brand, borderRadius: S.radius,
        paddingVertical: 14, alignItems: "center", minHeight: 50, justifyContent: "center",
    },
    btnText: { color: C.onBrand, fontSize: F.row, fontWeight: "600" },
    hint: { fontSize: F.hint, lineHeight: 18, color: C.dim, marginTop: 10 },
});

const as = StyleSheet.create({
    sheet: { backgroundColor: C.bg, borderTopLeftRadius: 14, borderTopRightRadius: 14, paddingHorizontal: S.gutter, paddingTop: 8, gap: 12 },
    grabber: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, marginBottom: 6 },
    input: { fontSize: F.lead, color: C.text, paddingVertical: 6 },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: C.brandSoft, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
    chipText: { color: C.brand, fontSize: F.chip },
    dot: { width: 7, height: 7, borderRadius: 4 },
    pills: { flexDirection: "row", gap: 8 },
    foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 2 },
    footHint: { fontSize: F.meta, color: C.faint },
    send: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" },
});

/* ══ Connect screen ════════════════════════════════════════════════════════ */

export function ConnectScreen({ initial, onConnected }: {
    initial: Conn | null;
    /** May return Promise: parent awaits persistence; this component doesn't wait */
    onConnected: (c: Conn) => void | Promise<void>;
}) {
    const [url, setUrl] = useState(initial?.baseUrl ?? "");
    const [token, setToken] = useState(initial?.token ?? "");
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const insets = useSafeAreaInsets();

    async function connect() {
        const c: Conn = { baseUrl: normalizeBaseUrl(url), token: token.trim() };
        if (!c.baseUrl || !c.token) {
            setErr("地址与 token 都要填");
            return;
        }
        setBusy(true);
        setErr(null);
        const r = await ping(c);
        setBusy(false);
        if (!r.ok) {
            setErr(r.message);
            return;
        }
        void onConnected(c);
    }

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: C.bg }}
            contentContainerStyle={[cs.page, { paddingTop: insets.top + 24 }]}
            keyboardShouldPersistTaps="handled"
        >
            <Text style={cs.title}>结绳</Text>
            <Text style={cs.lead}>数据存在你自己的思源里。填思源的内核地址与 API token 即可。</Text>

            <Text style={cs.label}>思源地址</Text>
            <TextInput
                testID="connect-url"
                value={url}
                onChangeText={setUrl}
                placeholder="http://192.168.5.5:6807"
                placeholderTextColor={C.faint}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={cs.input}
            />

            <Text style={cs.label}>API token</Text>
            <TextInput
                testID="connect-token"
                value={token}
                onChangeText={setToken}
                placeholder="思源里 设置 → 关于 → API token"
                placeholderTextColor={C.faint}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                style={cs.input}
            />

            {err ? <Text testID="connect-error" style={cs.err}>{err}</Text> : null}

            <Pressable
                testID="connect-submit"
                accessibilityLabel="测试连接并进入"
                onPress={() => void connect()}
                disabled={busy}
                style={({ pressed }) => [cs.btn, (busy || pressed) && { opacity: 0.75 }]}
            >
                {busy ? <ActivityIndicator color={C.onBrand} /> : <Text style={cs.btnText}>测试连接并进入</Text>}
            </Pressable>

            <Text style={cs.hint}>提示：手机与思源要在同一网络；局域网用 http://内网IP:端口。</Text>
        </ScrollView>
    );
}

/** Home list/view entry (for TodoHome) */
export interface HomeEntry {
    id: string;
    label: string;
    icon?: () => React.ReactNode;
    count?: number;
    group: string;
}

/** View → colored icon (Todoist: one color per view, not uniform gray) */
export function viewIcon(id: ViewId, size = 20) {
    const color = VIEW_COLOR[id] ?? C.dim;
    switch (id) {
        case "today": return Icon.sun({ size, color }); // Sun: distinguishes from Next 7 days' calendar
        case "tomorrow": return Icon.clock({ size, color });
        case "next7": return Icon.calendar({ size, color });
        case "inbox": return Icon.inbox({ size, color });
        case "all": return Icon.all({ size, color });
        case "done": return Icon.check({ size, color });
        // These four views have no dedicated icon yet; reuse tag (same as before)
        case "board":
        case "calendar":
        case "matrix":
        case "stats":
            return Icon.tag({ size, color });
    }
}

/* ══ New-task sheet ════════════════════════════════════════════════════════ */

const PRI_CYCLE: (Priority | "none")[] = ["none", "high", "medium", "low"];
const PRI_LABEL: Record<string, string> = { high: "高", medium: "中", low: "低" };

export function AddSheet({ host, lists, onClose, onCreated, initialDue }: {
    host: ViewHost;
    lists: string[];
    onClose: () => void;
    /**
     * After creating one → hand out the kernel-returned id together with **this input**.
     *
     * Why not just say "created, go refresh": writes take ~2.5s to become visible to SQL,
     * refresh necessarily fetches a snapshot **without it**, and App has no kernel push/polling → no later refresh →
     * on device: "created, invisible until restart". Callers use both for optimistic `store.add()`.
     * `id` null means write failed; caller must not insert any row.
     */
    onCreated: (id: string | null, input: NewTask) => void;
    /** Due date carried on open (calendar ＋ uses selected day). User-typed date still wins */
    initialDue?: string | null;
}) {
    const [text, setText] = useState("");
    const [due, setDue] = useState<string | null | undefined>(undefined);
    // initialDue is only a **fallback**: user-typed date wins, and a manual clear stays cleared

    const [pri, setPri] = useState<Priority | "none" | undefined>(undefined);
    const [list, setList] = useState<string | undefined>(undefined);
    const [showLists, setShowLists] = useState(false);
    const [busy, setBusy] = useState(false);
    const inputRef = useRef<TextInput>(null);
    const insets = useSafeAreaInsets();

    const today = host.today();
    // "Tomorrow" derives from today (pure) — no clock read during render; when today changes across midnight it follows
    const tmr = addDaysStr(today, 1);
    const parsed = useMemo(() => parseQuickAdd(text, new Date()), [text]);

    /**
     * Close: clear unsubmitted input, then hand to parent (parent unmounts this component).
     *
     * ★ Don't change to "always mounted + `visible` toggle". Tried: that keeps this `<Modal>` alive,
     * and detail `TaskSheet` is also a `<Modal>` — with two Dialogs alive, **detail sheet wouldn't open** (measured;
     * screenshot proof), flows 05/06/09 all red together. Unmount-to-close is this App's established shape.
     */
    const close = useCallback(() => {
        setText(""); setDue(undefined); setPri(undefined); setList(undefined); setShowLists(false);
        onClose();
    }, [onClose]);

    const effDue = due !== undefined ? due : (parsed.due ?? initialDue ?? null);
    const effPri = pri !== undefined ? pri : (parsed.priority ?? "none");
    const effList = list !== undefined ? list : (parsed.list ?? "");
    const canSave = !!parsed.title.trim() && !busy;

    useEffect(() => {
        const t = setTimeout(() => inputRef.current?.focus(), 120);
        return () => clearTimeout(t);
    }, []);

    async function save(keepOpen: boolean) {
        const title = parsed.title.trim();
        if (!title || busy) { return; }
        setBusy(true);
        try {
            // Same as web: write all attributes at once, no "create then patch"
            const input: NewTask = {
                title,
                due: effDue,
                priority: effPri ?? "none",
                list: effList || undefined,
                repeat: parsed.repeat,
                tags: parsed.tags,
            };
            const id = await host.createTask(input);
            // ★ Hand out first (caller does optimistic insert), then close — closing doesn't mean it's visible
            onCreated(id, input);
            setText(""); setDue(undefined); setPri(undefined); setList(undefined);
            if (keepOpen) {
                inputRef.current?.focus();
            } else {
                /**
                 * Blur + dismiss keyboard, then close the panel.
                 *
                 * `blur()` moves focus off the Modal's `TextInput`, then `Keyboard.dismiss()` can
                 * dismiss the IME with the main window's token (reversed order doesn't work — measured).
                 */
                inputRef.current?.blur();
                Keyboard.dismiss();
                close();
            }
        } finally {
            setBusy(false);
        }
    }

    const dueLabel = effDue === today ? "今天" : effDue === tmr ? "明天"
        : effDue ? `${effDue.slice(4, 6)}-${effDue.slice(6, 8)}` : "日期";

    return (
        <Modal visible transparent animationType="slide" onRequestClose={close}>
            <KeyboardAvoidingView
                behavior={Platform.OS === "ios" ? "padding" : undefined}
                style={{ flex: 1, justifyContent: "flex-end" }}
            >
                <Pressable style={{ flex: 1 }} onPress={close} />
                <View style={[as.sheet, { paddingBottom: insets.bottom + 12 }]}>
                    <View style={as.grabber} />
                    <TextInput
                        testID="add-input"
                        ref={inputRef}
                        value={text}
                        onChangeText={setText}
                        placeholder="记一笔…  *明天 !1 ~工作"
                        placeholderTextColor={C.faint}
                        style={as.input}
                        multiline={false}
                        onSubmitEditing={() => void save(true)}
                        blurOnSubmit={false}
                        returnKeyType="done"
                    />

                    {/* ★ Render parsed results as chips (light red bg + brand text) — not a gray hint line */}
                    {parsed.title.trim() ? (
                        <View style={as.chips}>
                            {effDue ? <Chip text={dueLabel} /> : null}
                            {effPri && effPri !== "none" ? (
                                <View style={as.chip}>
                                    <View style={[as.dot, { backgroundColor: C.pri[effPri] }]} />
                                    <Text style={as.chipText}>{PRI_LABEL[effPri]}</Text>
                                </View>
                            ) : null}
                            {/* List symbol is `~` (`#` is a tag) — this used to show `#list name`,
                                teaching the wrong symbol: typing that never lands in My Lists */}
                            {effList ? <Chip text={`~${effList}`} /> : null}
                        </View>
                    ) : null}

                    <View style={as.pills}>
                        <Pill
                            icon={Icon.calendar({ size: 15, color: effDue ? C.brand : C.dim })}
                            label={dueLabel}
                            active={!!effDue}
                            onPress={() => setDue(effDue ? null : tmr)}
                        />
                        <Pill
                            icon={Icon.flag({ size: 15, color: effPri !== "none" ? C.brand : C.dim })}
                            label={effPri === "none" ? "优先级" : `优先级 ${PRI_LABEL[effPri]}`}
                            active={effPri !== "none"}
                            onPress={() => {
                                const i = PRI_CYCLE.indexOf(effPri);
                                setPri(PRI_CYCLE[(i + 1) % PRI_CYCLE.length]);
                            }}
                        />
                        <Pill
                            icon={Icon.folder({ size: 15, color: effList ? C.brand : C.dim })}
                            label={effList || "清单"}
                            active={!!effList}
                            onPress={() => setShowLists(v => !v)}
                        />
                    </View>

                    {showLists && lists.length > 0 ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 44 }}>
                            <View style={{ flexDirection: "row", gap: 8 }}>
                                {lists.map(l => (
                                    <Pill key={l} label={l} active={l === effList} onPress={() => setList(l)} />
                                ))}
                            </View>
                        </ScrollView>
                    ) : null}

                    <View style={as.foot}>
                        <Text style={as.footHint}>回车继续记下一条</Text>
                        <Pressable
                            testID="add-send"
                            accessibilityLabel="保存"
                            onPress={() => void save(false)}
                            disabled={!canSave}
                            style={({ pressed }) => [as.send, (!canSave || pressed) && { opacity: 0.5 }]}
                        >
                            {busy ? <ActivityIndicator color={C.onBrand} size="small" /> : Icon.send({ size: 20, color: C.onBrand })}
                        </Pressable>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

function Chip({ text }: { text: string }) {
    return (
        <View style={as.chip}>
            <Text style={as.chipText}>{text}</Text>
        </View>
    );
}
