/**
 * Body rendering — draws block content by kind (images, headings, todos, quotes, code, refs, files)
 * instead of printing raw markdown. Supports all block kinds from `classifyBlock`, not only paragraphs.
 *
 * ## Measured facts about fetching images (verified against real kernel)
 *
 * Assets live at `<base>/assets/…` and **require the token** (with = 200, without = 401).
 * The token is passed in the image URL (see `NoteImage`); no proxy is needed.
 *
 * ## Attachment handling (deliberate, not laziness)
 *
 * There is no local attachment preview yet. Tap an attachment row → "Open in SiYuan" for that task
 * (same action exists in the ⋮ menu). **No dead buttons.**
 */

import type { BodySegment } from "@quipulo/ui/views/bodySegments";
import { C, F, S } from "@quipulo/ui/mobile/theme";
import { assetUrl, parseBodySegments } from "@quipulo/ui/views/bodySegments";
import { classifyBlock } from "@quipulo/ui/views/bodyTypes";
import { useState } from "react";

/* eslint-disable react/no-array-index-key -- Segments are a deterministic parse of **one text**, with no natural id:
   in a single render they are fully determined by `text`, order and content never change, and segments hold no state
   needing stability, so index keys cause no state mismatch. Not "content as key": identical text/images can repeat
   within one paragraph and collide (triggering React's duplicate key warning). */
import { Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";

const styles = StyleSheet.create({
    // **Character-identical** to the existing `notePara` (same typography, not a second system; change that here too)
    para: { fontSize: F.body, color: C.text, lineHeight: 23, paddingHorizontal: S.gutter, paddingVertical: 4 },
    image: {
        marginHorizontal: S.gutter, marginVertical: 6, height: 220,
        borderRadius: S.radius, backgroundColor: C.hover,
    },
    remote: { fontSize: F.body, color: C.dim, lineHeight: 23, paddingHorizontal: S.gutter, paddingVertical: 4 },
    failed: { fontSize: F.body, color: C.dim, lineHeight: 23, paddingHorizontal: S.gutter, paddingVertical: 4 },
    fileRow: {
        flexDirection: "row", alignItems: "center", gap: 8,
        marginHorizontal: S.gutter, marginVertical: 6,
        paddingVertical: 10, paddingHorizontal: 12,
        borderRadius: S.radius, backgroundColor: C.bgSide,
    },
    fileLabel: { flex: 1, fontSize: F.body, color: C.brand, fontWeight: "600" },
    fileHint: { fontSize: F.meta, color: C.dim },

    /* ── Block-level styles (all use design tokens; check design tokens gate before editing) ── */
    heading: { color: C.text, paddingHorizontal: S.gutter, paddingTop: 8, paddingBottom: 2, lineHeight: 28 },
    todoRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: S.gutter, paddingVertical: 4 },
    box: {
        width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, borderColor: C.faint,
        alignItems: "center", justifyContent: "center", marginTop: 2,
    },
    boxDone: { backgroundColor: C.dim, borderColor: C.dim },
    boxMark: { color: C.onBrand, fontSize: F.hint },
    todoText: { flex: 1, fontSize: F.body, color: C.text, lineHeight: 23 },
    todoDone: { color: C.done, textDecorationLine: "line-through" },
    quote: {
        borderLeftWidth: 3, borderLeftColor: C.line, marginHorizontal: S.gutter,
        paddingLeft: 10, paddingVertical: 2,
    },
    quoteText: { fontSize: F.body, color: C.dim, lineHeight: 23 },
    codeBox: {
        marginHorizontal: S.gutter, marginVertical: 6, padding: 10,
        borderRadius: S.radius, backgroundColor: C.bgSide,
    },
    codeLang: { fontSize: F.hint, color: C.faint, marginBottom: 4 },
    code: {
        fontFamily: Platform.select({ android: "monospace", ios: "Menlo", default: "monospace" }),
        fontSize: F.meta, color: C.text, lineHeight: 19,
    },
    refRow: { marginHorizontal: S.gutter, paddingVertical: 4 },
    refText: { fontSize: F.body, color: C.brand, lineHeight: 23 },
});

export interface Assets {
    baseUrl: string;
    token: string;
}

/** One image: must speak up on load failure (otherwise the user just sees a blank patch) */
export function NoteImage({ path, alt, assets }: { path: string; alt: string; assets: Assets }): React.ReactNode {
    const [failed, setFailed] = useState(false);
    if (/^https?:\/\//.test(path) && !path.startsWith(assets.baseUrl)) {
        // External image: labelled, not loaded (avoids arbitrary network loads and privacy surface on phone)
        return <Text style={styles.remote}>［外链图片］{alt || path}</Text>;
    }
    if (failed) {
        return <Text style={styles.failed}>［图片加载失败］{alt || path}</Text>;
    }
    // ★ Token **must go in the URL**, not just headers.
    //
    // Device verification: on a real device `<Image source={{ uri, headers: { Authorization } }}>`
    // **did not send the headers**, the kernel returned 401 (logs showed code=401 Unauthorized),
    // so the UI showed "image failed to load". Meanwhile `?token=…` without headers returns 200 — SiYuan's own web
    // shows images with `<img>`, which takes the same route (img tags can't send headers either).
    //
    // Cost: token appears in the URL. So logs below **must redact it**.
    const uri = `${assetUrl(assets.baseUrl, path)}?token=${encodeURIComponent(assets.token)}`;
    const safe = `${assetUrl(assets.baseUrl, path)}?token=***`;
    return (
        <Image
            source={{ uri }}
            onError={(e) => {
                console.warn(`[image] load failed uri=${safe} err=${JSON.stringify(e.nativeEvent ?? {})}`);
                setFailed(true);
            }}
            accessibilityLabel={alt || "图片"}
            resizeMode="contain"
            style={styles.image}
        />
    );
}

/** Heading sizes: **only three tiers** (h1/h2, h3/h4, h5/h6) — finer steps are just noise on phone */
const HEADING_STYLE = {
    1: { fontSize: F.title, fontWeight: "700" },
    2: { fontSize: F.title, fontWeight: "600" },
    3: { fontSize: F.lead, fontWeight: "600" },
    4: { fontSize: F.lead, fontWeight: "500" },
    5: { fontSize: F.row, fontWeight: "600" },
    6: { fontSize: F.row, fontWeight: "500" },
} as const;

export function NoteBody({ id, text, assets, onOpenBlock, onToggleTodo }: {
    /** Block id — todo toggling writes back to **this block** (an `l` container has multiple lines, not a unit) */
    id?: string;
    text: string;
    assets: Assets | null;
    /** Used by attachment row / block ref "Open in SiYuan" — same action as the ⋮ menu */
    onOpenBlock: () => void;
    /**
     * Todo toggle: **flip only `[ ]` ↔ `[X]`**, not a single other character.
     *
     * Write-back must include **this line's own markdown** (`updateBlock` replaces text too —
     * measured on real kernel: wrong text turns todo B into todo A).
     */
    onToggleTodo?: (blockId: string, markdown: string) => void;
}): React.ReactNode {
    const block = classifyBlock(text);

    switch (block.kind) {
        case "heading":
            return <Text style={[styles.heading, HEADING_STYLE[block.level]]}>{block.text}</Text>;

        case "todo": {
            const done = block.done;
            return (
                <View style={styles.todoRow}>
                    <Pressable
                        testID={id ? `body-todo-${id}` : undefined}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: done }}
                        accessibilityLabel={done ? "标记未完成" : "标记完成"}
                        disabled={!id || !onToggleTodo}
                        onPress={() => { if (id && onToggleTodo) { onToggleTodo(id, text); } }}
                        style={[styles.box, done ? styles.boxDone : null]}
                    >
                        {done ? <Text style={styles.boxMark}>✓</Text> : null}
                    </Pressable>
                    <Text style={[styles.todoText, done ? styles.todoDone : null]}>{block.text}</Text>
                </View>
            );
        }

        case "bullet":
            return <Text style={styles.para}>{"•  "}{block.text}</Text>;

        case "ordered":
            return <Text style={styles.para}>{block.marker}{"  "}{block.text}</Text>;

        case "quote":
            return (
                <View style={styles.quote}>
                    <Text style={styles.quoteText}>{block.text}</Text>
                </View>
            );

        case "code":
            return (
                <View style={styles.codeBox}>
                    {block.lang ? <Text style={styles.codeLang}>{block.lang}</Text> : null}
                    <Text style={styles.code}>{block.code}</Text>
                </View>
            );

        /**
         * Block ref: strip the id, keep anchor text (measured kernel form is `((id "anchor text"))`).
         * Tap = "Open in SiYuan", same exit as attachment rows — no dead buttons.
         */
        case "ref":
            return (
                <Pressable
                    onPress={onOpenBlock}
                    style={styles.refRow}
                    accessibilityRole="button"
                    accessibilityLabel={`引用 ${block.text}，在思源里打开`}
                >
                    <Text style={styles.refText} numberOfLines={2}>［引用］{block.text}</Text>
                </Pressable>
            );

        case "paragraph":
        default:
            return <ParagraphBody text={text} assets={assets} onOpenBlock={onOpenBlock} />;
    }
}

/** Paragraph: reuse segment rendering (image / attachment / plain text), behavior unchanged */
function ParagraphBody({ text, assets, onOpenBlock }: {
    text: string;
    assets: Assets | null;
    onOpenBlock: () => void;
}): React.ReactNode {
    const segments: BodySegment[] = parseBodySegments(text);
    return (
        <>
            {segments.map((seg, i) => {
                if (seg.kind === "text") {
                    return <Text key={`t${i}`} style={styles.para}>{seg.text}</Text>;
                }
                if (seg.kind === "image") {
                    // If connection info is missing (shouldn't happen), degrade to text rather than leaving blank
                    return assets
                        ? <NoteImage key={`i${i}`} path={seg.path} alt={seg.alt} assets={assets} />
                        : <Text key={`i${i}`} style={styles.failed}>［图片］{seg.alt || seg.path}</Text>;
                }
                return (
                    <Pressable key={`f${i}`} onPress={onOpenBlock} style={styles.fileRow}
                        accessibilityRole="button" accessibilityLabel={`附件 ${seg.label}，在思源里打开`}>
                        <Text style={styles.fileLabel} numberOfLines={1}>📎 {seg.label}</Text>
                        <Text style={styles.fileHint}>在思源里打开</Text>
                    </Pressable>
                );
            })}
        </>
    );
}
