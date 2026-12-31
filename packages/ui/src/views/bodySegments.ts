/**
 * Splits a body markdown paragraph into **renderable segments** — so images/attachments actually display on mobile.
 *
 * ## Why this exists
 *
 * Body rendering used to print markdown literally (`taskSheet.tsx` `<Text>{p.text}</Text>`) → images
 * showed on mobile as literal `![name](assets/xxx.png)`.
 *
 * This module only does **parsing** (pure functions, unit-testable); rendering and image URLs live in the component layer.
 *
 * ## Only handles "images/file links within a paragraph"
 *
 * In SiYuan bodies, images and attachments are **inline nodes within a paragraph** (markdown `![]()` / `[]()`),
 * so no tree traversal is needed — scanning the paragraph's markdown suffices. **Block-level** structures like
 * lists/headings/code blocks are handled by `bodyBlocks` / `bodyTypes`.
 *
 * ## Boundaries (deliberately conservative)
 *
 * - Only `http(s)://`, `api/asset/` and **local assets** starting with `assets/` are recognized; other external images are left literal
 *   (avoids arbitrary network loading and privacy surface on mobile).
 * - Unrecognized markdown stays literal text — **never swallowed** (user-written content must not disappear in the render layer).
 */

export interface TextSegment {
    kind: "text";
    text: string;
}

export interface ImageSegment {
    kind: "image";
    /** Path written in the body (`assets/xxx.png`) */
    path: string;
    /** Alt text for accessibility / load failure */
    alt: string;
}

export interface FileSegment {
    kind: "file";
    path: string;
    /** Link text (filename by default) */
    label: string;
}

export type BodySegment = TextSegment | ImageSegment | FileSegment;

/** Image: `![alt](path)` (path must have no spaces; spaced form is kept as literal text) */
const IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
/** Link: `[label](path)`. **Must be scanned after images**, otherwise it eats the tail of `![..]` */
const LINK_RE = /(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Only local assets or http(s) count as renderable media; others (e.g. `#anchor`) stay plain text */
function isMediaPath(path: string): boolean {
    return /^assets\//.test(path) || /^https?:\/\//.test(path) || /^\/?api\/asset\//.test(path);
}

/** Position and output of one match in the text */
interface Hit {
    index: number;
    end: number;
    segment: ImageSegment | FileSegment;
}

function collect(text: string, re: RegExp, make: (m: RegExpExecArray) => ImageSegment | FileSegment): Hit[] {
    const out: Hit[] = [];
    re.lastIndex = 0;
    for (;;) {
        const m = re.exec(text);
        if (!m) {
            break;
        }
        const media = m[3] ?? m[2];
        if (isMediaPath(media)) {
            out.push({ index: m.index, end: m.index + m[0].length, segment: make(m) });
        }
    }
    return out;
}

/**
 * Parse one body paragraph. Returned order matches the source; adjacent plain text merges into one text segment.
 *
 * Mixed images and links in the same paragraph are ordered by **position** — my first version scanned all images then all links,
 * so input like `Figure A text [attachment](assets/b.pdf)` put the attachment first (wrong order,
 * user-visible output differed from SiYuan). Test case `BS-3` guards this.
 */
export function parseBodySegments(markdown: string): BodySegment[] {
    const text = markdown ?? "";
    if (!text) {
        return [];
    }
    const hits: Hit[] = [
        ...collect(text, new RegExp(IMAGE_RE.source, "g"), m => ({
            kind: "image" as const,
            path: m[2],
            alt: m[1] || m[2].split("/").pop() || "",
        })),
        ...collect(text, new RegExp(LINK_RE.source, "g"), m => ({
            kind: "file" as const,
            path: m[2],
            // i18n-exempt: fallback for App body parsing (desktop plugin uses SiYuan's native editor)
            label: m[1].trim() || m[2].split("/").pop() || "附件",
        })),
    ].sort((a, b) => a.index - b.index);

    const out: BodySegment[] = [];
    let cursor = 0;
    for (const hit of hits) {
        if (hit.index < cursor) {
            continue; // Overlaps the previous segment (tail of image syntax) → skip to avoid duplicate rendering
        }
        const between = text.slice(cursor, hit.index);
        if (between.trim()) {
            out.push({ kind: "text", text: between });
        }
        out.push(hit.segment);
        cursor = hit.end;
    }
    const tail = text.slice(cursor);
    if (tail.trim()) {
        out.push({ kind: "text", text: tail });
    }
    return out;
}

/**
 * Asset image URL.
 *
 * **Verified on a real kernel**: assets are served at `<base>/assets/…` and **require a token** (with = 200, without = 401).
 * So the App fetches images with `<Image source={{ uri, headers: { Authorization: `Token …` } }}>`
 * — RN's Image supports request headers, no proxy needed.
 */
export function assetUrl(baseUrl: string, path: string): string {
    const base = (baseUrl ?? "").replace(/\/+$/, "");
    const p = (path ?? "").replace(/^\/+/, "");
    return `${base}/${p}`;
}
