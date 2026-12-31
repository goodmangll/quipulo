/**
 * Body editor — **one continuous text flow**.
 *
 * ## Why this shape (the previous version was wrong)
 *
 * The previous version was "one paragraph = one input + ↑↓✕ buttons per line" — a block-editor layout.
 * User feedback was "can only write paragraph by paragraph, nowhere near a notes app". Notes-app feel is:
 *
 * - Write anywhere, **Enter starts the next paragraph**, no "+ paragraph" button
 * - Backspace deletes, no "✕" button
 * - Ten paragraphs in a row live in **the same input**, not one input per paragraph
 *
 * So here: **consecutive plain-text paragraphs merge into one multiline input**; only images/attachments break the
 * text flow (an input can't draw images). Block splits exist only in the **data layer**; the UI no longer exposes them.
 *
 * ## Local first
 *
 * Typing makes **zero kernel calls** (`onChangeText` only edits the local draft);
 * on blur / close a diff is computed once, translating text differences into minimal block operations
 * (`planBodySync` → `applyBodyPlan`).
 *
 * ## Why not re-read the kernel after submit
 *
 * SiYuan SQL has a 2.5–4s index delay for new blocks. Re-reading immediately after submit may return old content,
 * rolling back what the user just wrote. So compute locally from the plan (`applyPlanToBlocks`) —
 * and an invariant test guarantees "planning again after applying is empty", so no duplicate inserts.
 */

import type { BodyBlock, BodyChunk, TextChunk } from "@quipulo/ui/views/bodyChunks";
import type { ViewHost } from "@quipulo/ui/views/host";
import type { Assets } from "./noteBody";
import { fileMarkdown, imageMarkdown, uploadAsset } from "@quipulo/siyuan-client/api/assets";
import { applyBodyPlan } from "@quipulo/ui/app/bodyApply";
import { applyPlanToBlocks, planBodySync } from "@quipulo/ui/app/bodySync";
import { C, F, S } from "@quipulo/ui/mobile/theme";
import { bodyChunks, isPlainTextBlock } from "@quipulo/ui/views/bodyChunks";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isImageName, pickAnyFile, pickImageFromCamera, pickImageFromLibrary } from "./attach";
import { NoteImage } from "./noteBody";

/** Top bar vertical padding: safe area adds on top of it */
const TOP_BAR_PAD = 12;

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: C.bg },
    topBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: S.gutter,
        paddingVertical: TOP_BAR_PAD,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: C.line,
    },
    title: { fontSize: F.title, fontWeight: "600", color: C.text },
    iconBtn: { width: S.touch, height: S.touch, alignItems: "center", justifyContent: "center" },
    icon: { fontSize: F.title, color: C.dim },
    plus: { fontSize: F.title, color: C.brand },
    attachBar: { flexDirection: "row", gap: S.radius, paddingHorizontal: S.gutter, paddingVertical: S.radius },
    attachBtn: { flex: 1, paddingVertical: S.radius, borderRadius: S.radius, backgroundColor: C.bgSide, alignItems: "center" },
    attachText: { color: C.text, fontSize: F.body },
    scroll: { flex: 1 },
    scrollInner: { padding: S.gutter },
    input: { fontSize: F.body, lineHeight: F.body * 1.7, color: C.text, paddingVertical: 6, minHeight: 40 },
    richRow: { paddingVertical: S.radius, gap: 4 },
    richText: { fontSize: F.body, color: C.text },
    file: { fontSize: F.body, color: C.brand },
    tailPad: { height: 140 },
});

function AttachBtn({ label, testID, onPress }: { label: string; testID: string; onPress: () => void }): React.ReactNode {
    return (
        <Pressable testID={testID} onPress={onPress} style={styles.attachBtn} accessibilityRole="button" accessibilityLabel={label}>
            <Text style={styles.attachText}>{label}</Text>
        </Pressable>
    );
}

export function BodyFlow({ host, taskId, initial, assets, onClose, onChanged, toast }: {
    host: ViewHost;
    taskId: string;
    initial: BodyBlock[];
    /** Null while connection info isn't ready — images show a placeholder instead of a doomed URL */
    assets: Assets | null;
    onClose: () => void;
    onChanged?: () => void;
    toast: (msg: string) => void;
}): React.ReactNode {
    const [chunks, setChunks] = useState<BodyChunk[]>(() => bodyChunks(initial));
    /** Only edited chunks have drafts; draft = local first, typing doesn't hit the kernel */
    const [drafts, setDrafts] = useState<Record<number, string>>({});
    const [busy, setBusy] = useState(false);
    const [attachOpen, setAttachOpen] = useState(false);
    /** Cursor position: images/attachments insert at cursor, not "after the last paragraph" */
    /**
     * Cursor position. **Before any focus, treat as "end"**, not 0.
     *
     * Hit on device: user attached an image without tapping into the input, cursor stayed at 0 and the image
     * was inserted **before** all text (kernel really had `![img](…)first paragraph…`). Never focused means "continue at end".
     */
    const cursorRef = useRef<{ idx: number; at: number }>({ idx: 0, at: -1 });
    /**
     * Top bar must avoid the status bar.
     *
     * Hit on device: this Modal is full screen, top bar sits at screen edge, and the top-right `+`
     * sat under the status bar (time/signal) — taps were eaten by the system, attachment bar never opened.
     * The UI looked like it had a button while it wasn't tappable; only a real device exposes this.
     */
    const insets = useSafeAreaInsets();
    /**
     * Fallback commit after typing stops.
     *
     * Why required: with "commit only on blur", **typing then backgrounding / pressing back loses text** —
     * the user tapped nothing, input never blurred. Not theoretical: on device we typed three paragraphs then
     * queried the kernel, it was empty. Debounced commit plugs this hole (still zero kernel round-trips while typing; writes once stopped).
     */
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingRef = useRef<number | null>(null);

    /** Debounce callback calls commit, which is defined below — wire it via ref */
    const commitRef = useRef<((idx: number, override?: string) => Promise<boolean>) | null>(null);

    const scheduleCommit = useCallback((idx: number): void => {
        pendingRef.current = idx;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            const i = pendingRef.current;
            pendingRef.current = null;
            if (i !== null) void commitRef.current?.(i);
        }, 800);
    }, []);

    const textOf = useCallback(
        (idx: number): string => drafts[idx] ?? (chunks[idx].kind === "text" ? chunks[idx].text : ""),
        [drafts, chunks],
    );

    /** Current block order of the whole body (for re-chunking after commit) */
    const allBlocks = (cs: BodyChunk[]): BodyBlock[] =>
        cs.flatMap(c => (c.kind === "text" ? c.blocks : [c.block]));

    /** Commit every drafted chunk except `except` (before re-chunking, so nothing is lost) */
    const commitOthers = async (except: number): Promise<void> => {
        for (let i = 0; i < chunks.length; i++) {
            if (i === except) continue;
            const chunk = chunks[i];
            if (chunk.kind === "text" && drafts[i] !== undefined && drafts[i] !== chunk.text) {
                // eslint-disable-next-line ts/no-use-before-define -- commit ↔ commitOthers call each other naturally (must save others' text before re-chunking)
                await commit(i);
            }
        }
    };

    /** Commit one chunk of text: turn the whole-text diff into minimal block operations */
    const commit = async (idx: number, override?: string): Promise<boolean> => {
        const chunk = chunks[idx];
        if (chunk.kind !== "text") return true;
        const text = override ?? drafts[idx];
        if (text === undefined || text === chunk.text) return true;

        const ops = planBodySync(chunk.blocks, text);
        if (ops.length === 0) {
            setDrafts((d) => { const n = { ...d }; delete n[idx]; return n; });
            return true;
        }

        setBusy(true);
        try {
            const ids = await applyBodyPlan(host, taskId, { prevId: chunk.prevId }, ops);
            const nextBlocks = applyPlanToBlocks(chunk.blocks, ops, k => ids.get(k) ?? k);
            const replaced: TextChunk = { kind: "text", blocks: nextBlocks, text, prevId: chunk.prevId };
            const nextChunks: BodyChunk[] = chunks.map((c, j) => (j === idx ? replaced : c));

            // Text gained/lost an image → must re-chunk (images need their own line);
            // re-chunking rebuilds the whole list, so commit other drafts first to avoid losing what they're writing.
            if (nextBlocks.some(b => !isPlainTextBlock(b.text))) {
                await commitOthers(idx);
                setChunks(bodyChunks(allBlocks(nextChunks)));
            } else {
                setChunks(nextChunks);
            }
            setDrafts((d) => { const n = { ...d }; delete n[idx]; return n; });
            onChanged?.();
            return true;
        } catch (e) {
            // Keep local content but **tell the user it didn't sync** — failure must not look like success
            toast(`没同步到思源：${(e as Error).message}（本地已保留，可再试）`);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const commitAll = async (): Promise<void> => {
        for (let i = 0; i < chunks.length; i++) {
            if (chunks[i].kind === "text" && drafts[i] !== undefined) await commit(i);
        }
    };

    /** Pick file → upload → insert at **cursor** (not "after the last paragraph") */
    const attach = async (from: "library" | "camera" | "file"): Promise<void> => {
        setAttachOpen(false);
        let picked: { uri: string; name: string } | null = null;
        try {
            picked = from === "library" ? await pickImageFromLibrary()
                : from === "camera" ? await pickImageFromCamera() : await pickAnyFile();
        } catch (e) {
            toast((e as Error).message);
            return;
        }
        if (!picked) return;

        setBusy(true);
        try {
            const path = await uploadAsset({ name: picked.name, uri: picked.uri, read: async () => new Uint8Array() });
            const snippet = isImageName(picked.name) ? imageMarkdown(path, picked.name) : fileMarkdown(path, picked.name);
            // Cursor may sit on a rich block (image line) — no input there, nowhere to insert
            // (hit on device: upload succeeded but body didn't change because commit silently returned on non-text block).
            // Handle as "continue at end": fall to the end of the last editable text block.
            let idx = cursorRef.current.idx;
            let at = cursorRef.current.at;
            if (chunks[idx]?.kind !== "text") {
                const last = chunks.reduce((acc, c, i) => (c.kind === "text" ? i : acc), -1);
                if (last < 0) {
                    toast("这一篇里没有可写的地方");
                    return;
                }
                idx = last;
                at = -1;
            }
            const before = textOf(idx);
            const cut = at < 0 ? before.length : at;
            // Make the attachment **its own paragraph**: squeezed into the same block as text, that block becomes a
            // "rich block" whose text is no longer editable (see bodyChunks.ts). Pad a newline on each side.
            const padBefore = cut > 0 && !before.slice(0, cut).endsWith("\n") ? "\n" : "";
            const padAfter = cut < before.length && !before.slice(cut).startsWith("\n") ? "\n" : "";
            const inserted = before.slice(0, cut) + padBefore + snippet + padAfter + before.slice(cut);
            setDrafts(d => ({ ...d, [idx]: inserted }));
            // Commit immediately: attaching is an explicit action, shouldn't wait for blur.
            // Pass text explicitly — setDrafts is async, reading drafts from closure sees the old value.
            setChunks((cs) => {
                const copy: BodyChunk[] = [...cs];
                const c = copy[idx];
                if (c.kind === "text") copy[idx] = { kind: "text", blocks: c.blocks, text: c.text, prevId: c.prevId };
                return copy;
            });
            await commit(idx, inserted);
            toast("已插入");
        } catch (e) {
            toast(`上传失败：${(e as Error).message}`);
        } finally {
            setBusy(false);
        }
    };

    const close = async (): Promise<void> => {
        if (timerRef.current) clearTimeout(timerRef.current);
        await commitAll();
        onClose();
    };

    // Wire ref after commit is defined (debounce timer calls it)
    useEffect(() => {
        commitRef.current = commit;
    });

    // Keep content when backgrounded: leaving the app doesn't trigger blur
    useEffect(() => {
        const sub = AppState.addEventListener("change", (state) => {
            if (state !== "active") {
                if (timerRef.current) clearTimeout(timerRef.current);
                void commitAll();
            }
        });
        return () => sub.remove();
    });

    return (
        <Modal visible animationType="slide" onRequestClose={() => void close()} presentationStyle="fullScreen">
            <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.root}>
                <View style={[styles.topBar, { paddingTop: TOP_BAR_PAD + insets.top }]}>
                    <Pressable onPress={() => void close()} testID="body-close" style={styles.iconBtn} accessibilityLabel="关闭">
                        <Text style={styles.icon}>✕</Text>
                    </Pressable>
                    <Text style={styles.title}>正文</Text>
                    {busy
                        ? <ActivityIndicator style={styles.iconBtn} testID="body-busy" />
                        : (
                                <Pressable onPress={() => setAttachOpen(v => !v)} testID="body-attach" style={styles.iconBtn} accessibilityLabel="加图片或附件">
                                    <Text style={styles.plus}>＋</Text>
                                </Pressable>
                            )}
                </View>

                {attachOpen && (
                    <View style={styles.attachBar}>
                        <AttachBtn label="相册" testID="attach-library" onPress={() => void attach("library")} />
                        <AttachBtn label="拍照" testID="attach-camera" onPress={() => void attach("camera")} />
                        <AttachBtn label="文件" testID="attach-file" onPress={() => void attach("file")} />
                    </View>
                )}

                <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollInner} keyboardShouldPersistTaps="handled">
                    {chunks.map((chunk, idx) => chunk.kind === "text" ? (
                        <TextInput
                            key={`t-${chunk.blocks[0]?.id ?? "tail"}`}
                            testID={`body-text-${idx}`}
                            multiline
                            value={textOf(idx)}
                            onChangeText={(v) => { setDrafts(d => ({ ...d, [idx]: v })); scheduleCommit(idx); }}
                            onFocus={() => { cursorRef.current = { idx, at: textOf(idx).length }; }}
                            onSelectionChange={(e) => { cursorRef.current = { idx, at: e.nativeEvent.selection.start }; }}
                            onBlur={() => void commit(idx)}
                            placeholder={idx === 0 ? "写点什么…" : ""}
                            placeholderTextColor={C.faint}
                            style={styles.input}
                            textAlignVertical="top"
                        />
                    ) : (
                        <View key={`r-${chunk.block.id}`} style={styles.richRow} testID={`body-rich-${chunk.block.id}`}>
                            {chunk.segments.map(seg => seg.kind === "image"
                                ? (assets
                                        ? <NoteImage key={`i-${seg.path}`} path={seg.path} alt={seg.alt} assets={assets} />
                                        : <Text key={`i-${seg.path}`} style={styles.file}>［图片］{seg.alt || seg.path}</Text>)
                                : seg.kind === "file"
                                    ? <Text key={`f-${seg.path}`} style={styles.file}>📎 {seg.label}</Text>
                                    // Key by **content**, not array index: index keys make React misidentify rows when segments
                                    // are added/removed (and these segments do get added/removed)
                                    : <Text key={`t-${seg.text.slice(0, 24)}`} style={styles.richText}>{seg.text}</Text>)}
                        </View>
                    ))}
                    <View style={styles.tailPad} />
                </ScrollView>
            </KeyboardAvoidingView>
        </Modal>
    );
}
