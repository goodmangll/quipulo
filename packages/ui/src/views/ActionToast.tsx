/**
 * Lightweight action feedback toast: single-step actions such as "Undo" after save/delete.
 * Mounted directly on document.body, independent of any React root; only one is shown at a time.
 */
import { color, font, radius, space, surface } from "../theme/tokens";

let stack: HTMLElement | null = null;
const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();

function removeToast(el: HTMLElement): void {
    const timer = timers.get(el);
    if (timer !== undefined) {
        clearTimeout(timer);
        timers.delete(el);
    }
    el.remove();
    if (timers.size === 0 && stack) {
        stack.remove();
        stack = null;
    }
}

export function dismissActionToast(el?: HTMLElement): void {
    if (el) {
        removeToast(el);
        return;
    }
    for (const active of [...timers.keys()]) {
        removeToast(active);
    }
    if (stack) {
        stack.remove();
        stack = null;
    }
}

function ensureStack(): HTMLElement {
    if (stack?.isConnected) {
        return stack;
    }
    if (stack && !stack.isConnected) {
        for (const timer of timers.values()) {
            clearTimeout(timer);
        }
        timers.clear();
    }
    stack = document.createElement("div");
    stack.setAttribute("data-quipulo-action-toast-stack", "1");
    stack.style.position = "fixed";
    stack.style.left = "50%";
    stack.style.bottom = "24px";
    stack.style.transform = "translateX(-50%)";
    stack.style.zIndex = "80";
    stack.style.display = "flex";
    stack.style.flexDirection = "column";
    stack.style.alignItems = "center";
    stack.style.gap = `${space.sm}px`;
    stack.style.maxWidth = "min(560px, calc(100vw - 32px))";
    document.body.appendChild(stack);
    return stack;
}

export function showActionToast(
    message: string,
    actionLabel?: string,
    onAction?: () => void | Promise<void>,
    timeoutMs = 6000,
): void {
    if (typeof document === "undefined") {
        return;
    }
    const el = document.createElement("div");
    el.className = "quipulo-toast-in";
    el.setAttribute("data-quipulo-action-toast", "1");
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.style.display = "flex";
    el.style.alignItems = "center";
    el.style.gap = `${space.sm}px`;
    el.style.maxWidth = "100%";
    el.style.boxSizing = "border-box";
    el.style.padding = `${space.sm}px ${space.md}px`;
    el.style.background = surface.card;
    el.style.color = "inherit";
    el.style.border = `1px solid ${surface.cardBorder}`;
    el.style.borderRadius = radius.lg;
    el.style.boxShadow = surface.popoverShadow;
    el.style.fontSize = font.small;
    el.style.fontFamily = "inherit";
    const msg = document.createElement("span");
    msg.textContent = message;
    el.appendChild(msg);
    if (actionLabel && onAction) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = actionLabel;
        btn.setAttribute("data-quipulo-toast-action", "1");
        btn.style.border = "none";
        btn.style.background = "transparent";
        btn.style.color = color.primaryText;
        btn.style.cursor = "pointer";
        btn.style.fontFamily = "inherit";
        btn.style.fontSize = font.small;
        btn.style.fontWeight = "600";
        btn.style.padding = `${space.hair}px ${space.xs}px`;
        btn.addEventListener("click", () => {
            removeToast(el);
            void Promise.resolve(onAction()).catch(() => undefined);
        });
        el.appendChild(btn);
    }
    ensureStack().appendChild(el);
    timers.set(el, setTimeout(() => { removeToast(el); }, timeoutMs));
}
