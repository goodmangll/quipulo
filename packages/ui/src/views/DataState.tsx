/**
 * View-level state placeholder: loading / failure retry.
 * Each view still provides its own empty-state copy (e.g. "No tasks here"); do not cover that with this.
 */
import { useI18n } from "../i18n/context";
import { color, font, leading, muted, radius, space, surface } from "../theme/tokens";

export function LoadingState({ label }: { label?: string }): React.ReactElement {
    const { t } = useI18n();
    return (
        <div
            data-quipulo-state="loading"
            role="status"
            aria-live="polite"
            style={{
                padding: space.xxl, textAlign: "center",
                fontSize: font.small, color: muted.color,
            }}
        >
            {label ?? t("state.loading")}
        </div>
    );
}

export function ErrorState({ message, onRetry, busy = false }: {
    message: string;
    onRetry: () => void;
    busy?: boolean;
}): React.ReactElement {
    const { t } = useI18n();
    return (
        <div
            data-quipulo-state="error"
            role="alert"
            style={{
                margin: space.lg, padding: `${space.lg}px ${space.xl}px`,
                display: "flex", alignItems: "center", gap: space.md, flexWrap: "wrap",
                border: `1px solid ${surface.cardBorder}`, borderRadius: radius.lg,
                background: surface.card, color: color.dangerText, fontSize: font.small,
            }}
        >
            <span style={{ flex: 1, minWidth: 160 }}>{message}</span>
            <button
                type="button"
                data-quipulo-retry="1"
                disabled={busy}
                aria-busy={busy}
                onClick={onRetry}
                style={{
                    border: `1px solid ${surface.cardBorder}`, background: surface.card,
                    color: "inherit", cursor: busy ? "default" : "pointer", fontFamily: "inherit",
                    opacity: busy ? 0.55 : 1,
                    fontSize: font.small, padding: `${space.xs}px ${space.md}px`,
                    borderRadius: radius.md, fontWeight: 600,
                }}
            >
                {busy ? t("state.loading") : t("action.retry")}
            </button>
        </div>
    );
}

export function EmptyState({ message }: { message: string }): React.ReactElement {
    return (
        <div
            data-quipulo-state="empty"
            style={{
                padding: space.xxl, textAlign: "center", color: muted.color,
                fontSize: font.base, lineHeight: leading.relaxed,
            }}
        >
            {message}
        </div>
    );
}
