/**
 * Inline title editing.
 *
 * Why a separate component mounted in the **row header** rather than in the edit area:
 * an extra title input in the expanded area would show the same title twice on screen (once in the header, once in the edit area),
 * which immediately looks duplicate. The title belongs to this row, so it turns into an input in place —
 * normally it looks like text, and only shows a border on focus.
 */
import type { ViewHost } from "./host";
import type { ViewTask } from "./model";
import { useRef, useState } from "react";
import { useI18n } from "../i18n/context";
import { font, leading, muted, radius, space, surface } from "../theme/tokens";

export function InlineTitle({ task, host, onChanged }: {
    task: ViewTask;
    host: ViewHost;
    /** Notify the list to reload after a successful rename */
    onChanged: () => void;
}) {
    const { t } = useI18n();
    const [title, setTitle] = useState(task.title);
    const dirtyRef = useRef(false);
    const [focused, setFocused] = useState(false);

    const commit = (): void => {
        // Don't write if unchanged: a blur should not cost a kernel round trip (and avoids writing back an empty title)
        if (!dirtyRef.current || title === task.title) {
            return;
        }
        dirtyRef.current = false;
        void host.renameTask(task.id, title).then(onChanged).catch((e: Error) => {
            host.toast?.(t("task.renameFailed", { detail: e.message }));
        });
    };

    return (
        <input
            data-quipulo-edit-title={task.id}
            value={title}
            aria-label={t("task.titleAria")}
            onChange={(e) => { dirtyRef.current = true; setTitle(e.target.value); }}
            onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); commit(); }}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    commit();
                    (e.target as HTMLInputElement).blur();
                }
            }}
            onClick={e => e.stopPropagation()}
            style={{
                width: "100%",
                border: "1px solid transparent",
                borderColor: focused ? "var(--b3-theme-primary)" : "transparent",
                background: focused ? surface.card : "transparent",
                color: "inherit",
                padding: `${space.hair}px ${space.xs}px`,
                borderRadius: radius.sm,
                fontSize: font.base,
                lineHeight: leading.normal,
                fontWeight: 400,
            }}
        />
    );
}

/** Static title display in the row header (used when collapsed; same font sizes as `InlineTitle` so toggling doesn't jump) */
export function titleTextStyle(): React.CSSProperties {
    return {
        fontSize: font.base,
        lineHeight: leading.normal,
        wordBreak: "break-word",
        padding: `${space.hair}px ${space.xs}px`,
    };
}

/** Placeholder for an empty title (same style as static display, just muted) */
export const emptyTitleStyle: React.CSSProperties = { color: muted.color };
