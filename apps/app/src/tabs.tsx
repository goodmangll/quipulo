/**
 * Bottom navigation + "To-dos" home (To Do look).
 *
 * ## Why it looks this way
 *
 * The user's reference is Microsoft To Do's sidebar: **colored icon + name + count on the right** on one page,
 * account identity at top, "＋ New list" at bottom. So the To-dos tab isn't a task list but a
 * **list index page** — tap into a list to see its tasks.
 *
 * ## Why reuse the drawer's data
 *
 * The home's `HomeEntry[]` (smart lists + my lists + counts + icons) is **already computed**;
 * this only changes layout, not fetching or list semantics — single source, one edit keeps both right.
 */

import type { HomeEntry } from "./screens";
import { C, F, S } from "@quipulo/ui/mobile/theme";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Icon } from "./ui";

/** Tab bar height: icon 22 + gap 3 + text line height + vertical padding (FAB offset uses the same number) */
export const TODO_TAB_BAR_H = 56;

const styles = StyleSheet.create({
    bar: {
        minHeight: TODO_TAB_BAR_H,
        flexDirection: "row",
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: C.line,
        backgroundColor: C.bg,
        paddingTop: 6,
    },
    tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 3, paddingBottom: 6 },
    tabLabel: { fontSize: F.hint, color: C.dim },
    tabLabelOn: { color: C.brand, fontWeight: "600" },
});

export type TabId = "todos" | "calendar" | "settings";

const TABS: { id: TabId; label: string; icon: (color: string) => React.ReactNode }[] = [
    { id: "todos", label: "待办", icon: color => Icon.check({ size: 22, color }) },
    { id: "calendar", label: "日历", icon: color => Icon.calendar({ size: 22, color }) },
    { id: "settings", label: "设置", icon: color => Icon.sliders({ size: 22, color }) },
];

/** Three bottom icons. Touch height = S.touch (44dp), meeting accessibility minimum */
export function BottomTabs({ active, onPick }: {
    active: TabId;
    onPick: (id: TabId) => void;
}): React.ReactNode {
    return (
        <View style={styles.bar} testID="bottom-tabs">
            {TABS.map((t) => {
                const on = t.id === active;
                const color = on ? C.brand : C.dim;
                return (
                    <Pressable
                        key={t.id}
                        testID={`tab-${t.id}`}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={t.label}
                        onPress={() => onPick(t.id)}
                        style={[styles.tab, { minHeight: S.touch }]}
                    >
                        {t.icon(color)}
                        <Text style={[styles.tabLabel, on ? styles.tabLabelOn : null]}>{t.label}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

const home = StyleSheet.create({
    scroll: { flex: 1, backgroundColor: C.bg },
    inner: { paddingBottom: 28 },
    group: { fontSize: F.meta, color: C.dim, paddingHorizontal: S.gutter, paddingTop: 14, paddingBottom: 6 },
    row: {
        flexDirection: "row", alignItems: "center", gap: 14,
        paddingHorizontal: S.gutter, minHeight: S.rowH,
    },
    rowLabel: { flex: 1, fontSize: F.row, color: C.text },
    count: { fontSize: F.meta, color: C.dim },
    sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: S.gutter, marginVertical: 6 },
    addRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: S.gutter, minHeight: S.rowH },
    addLabel: { fontSize: F.row, color: C.brand, fontWeight: "600" },
});

/** To-dos home: list index page (To Do look). Data shape identical to the drawer */
export function TodoHome({ items, active, onPick, onAddList }: {
    items: HomeEntry[];
    active: string;
    onPick: (id: string) => void;
    onAddList: () => void;
}): React.ReactNode {
    const groups: string[] = [];
    for (const it of items) {
        if (!groups.includes(it.group)) groups.push(it.group);
    }
    return (
        <ScrollView style={home.scroll} contentContainerStyle={home.inner} testID="todo-home">
            {groups.map(g => (
                <View key={g}>
                    {groups.indexOf(g) > 0 ? <View style={home.sep} /> : null}
                    {items.filter(it => it.group === g).map(it => (
                        <Pressable
                            key={it.id}
                            testID={`home-${it.id}`}
                            onPress={() => onPick(it.id)}
                            style={home.row}
                            accessibilityRole="button"
                            accessibilityLabel={it.label}
                        >
                            {it.icon?.() ?? null}
                            <Text style={[home.rowLabel, it.id === active ? { color: C.brand, fontWeight: "600" } : null]} numberOfLines={1}>
                                {it.label}
                            </Text>
                            {it.count ? <Text style={home.count}>{it.count}</Text> : null}
                        </Pressable>
                    ))}
                </View>
            ))}

            <View style={home.sep} />
            <Pressable testID="home-add-list" onPress={onAddList} style={home.addRow} accessibilityRole="button" accessibilityLabel="新建列表">
                <Text style={{ fontSize: F.title, color: C.brand }}>＋</Text>
                <Text style={home.addLabel}>新建列表</Text>
            </Pressable>
        </ScrollView>
    );
}

const set = StyleSheet.create({
    root: { flex: 1, backgroundColor: C.bg },
    block: { paddingHorizontal: S.gutter, paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
    k: { fontSize: F.meta, color: C.dim },
    v: { fontSize: F.body, color: C.text, marginTop: 4 },
    danger: { fontSize: F.body, color: C.danger, fontWeight: "600" },
});

/** Settings: minimal viable (account / kernel URL / disconnect) */
export function SettingsScreen({ name, mail, baseUrl, onDisconnect }: {
    name: string;
    mail: string;
    baseUrl: string;
    onDisconnect: () => void;
}): React.ReactNode {
    return (
        <View style={set.root} testID="settings-screen">
            <View style={set.block}>
                <Text style={set.k}>账号</Text>
                <Text style={set.v}>{name || "未连接"}{mail ? ` · ${mail}` : ""}</Text>
            </View>
            <View style={set.block}>
                <Text style={set.k}>内核地址</Text>
                <Text style={set.v}>{baseUrl || "—"}</Text>
            </View>
            <Pressable testID="settings-disconnect" onPress={onDisconnect} style={set.block} accessibilityRole="button" accessibilityLabel="断开连接">
                <Text style={set.danger}>断开连接</Text>
            </Pressable>
        </View>
    );
}
