/**
 * Inject the localized task submenu into an **already rendered** block-icon menu.
 *
 * ## Why this injection is needed
 *
 * SiYuan's `click-blockicon` is meant for plugins to add block-icon menu items, with the official
 * pattern `event.detail.menu.addItem({icon, label, click})`. But on **SiYuan 3.8.4**,
 * this event fires **after the menu renders**, so `addItem` only writes into data (`menu.menus`)
 * and not the DOM. On-device evidence:
 *
 * ```
 * [bm] after add:        menus = Custom block style / Task (test item)
 * [bm] +50ms late add:   menus = Custom block style / Task / Task (late) | DOM has it=false
 * ```
 *
 * And it's **not a misuse on our side** — another independent plugin `siyuan-plugin-task-list`
 * uses exactly the same pattern and its item doesn't appear either (both installed, neither shows up).
 *
 * ## So
 *
 * First use the official `addItem` (if SiYuan fixes the ordering later, this path just works),
 * then on the next tick check whether our item reached the DOM: if not, manually inject one using
 * SiYuan's own markup. The marker `data-quipulo-menu` makes it idempotent — repeated calls don't inject twice.
 *
 * ⚠️ This uses SiYuan's **internal classes** (`b3-menu__item`, etc.). It's a workaround,
 *    and this section should be deleted once SiYuan fixes event ordering. Signal: once
 *    `data-quipulo-menu` already appears in the DOM on its own, the official path works.
 */

import type { MenuItemLike } from "@quipulo/ui/panel/blockMenu";

/** Marker on items we inject, for idempotency / checking whether the official path works */
export const INJECT_MARK = "data-quipulo-menu";

/** Marker on submenu items */
const SUB_MARK = "data-quipulo-menu-item";

/** Marker on direct items in the title icon menu */
export const TITLE_MENU_MARK = "data-quipulo-title-menu";

function visibleTopMenu(doc: Document): HTMLElement | null {
    const menus = [...doc.querySelectorAll<HTMLElement>(".b3-menu")]
        .filter(m => !m.classList.contains("fn__none"));
    // Top-level menu: direct child is .b3-menu__items and contains menu items
    return menus.find((m) => {
        const box = m.querySelector(":scope > .b3-menu__items");
        return !!box && box.querySelectorAll(":scope > .b3-menu__item").length > 0;
    }) ?? null;
}

function el<K extends keyof HTMLElementTagNameMap>(
    doc: Document, tag: K, cls: string, text?: string,
): HTMLElementTagNameMap[K] {
    const n = doc.createElement(tag);
    n.className = cls;
    if (text !== undefined) {
        n.textContent = text;
    }
    return n;
}

function icon(doc: Document, href: string, small = false): SVGSVGElement {
    const NS = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(NS, "svg");
    svg.setAttribute("class", small ? "b3-menu__icon b3-menu__icon--small" : "b3-menu__icon");
    const use = doc.createElementNS(NS, "use");
    // ★ Must point to an **in-document symbol**: `<use href="iconQuipulo">` is a relative URL
    //   and can't resolve the <symbol>; on device getBBox() returned 0x0 — all 11 menu icons were blank.
    use.setAttribute("xlink:href", href.startsWith("#") ? href : `#${href}`);
    svg.appendChild(use);
    return svg;
}

/** Collapse menus after a click (SiYuan's own items call menu.close(); we only get a data object, so we can't) */
function closeMenus(doc: Document): void {
    for (const m of doc.querySelectorAll<HTMLElement>(".b3-menu")) {
        if (!m.classList.contains("fn__none")) {
            m.classList.add("fn__none");
        }
    }
}

/**
 * Inject into the visible block-icon menu.
 *
 * @returns true if injected (or already present); false when no menu is visible.
 */
export function injectTaskMenu(
    doc: Document,
    items: MenuItemLike[],
    iconHref: string,
    topLabel = "Tasks",
): boolean {
    if (items.length === 0) {
        return false;
    }
    const menu = visibleTopMenu(doc);
    if (!menu) {
        return false;
    }
    if (menu.querySelector(`[${INJECT_MARK}]`)) {
        return true; // Idempotent: already injected (or the official path works)
    }
    const box = menu.querySelector(":scope > .b3-menu__items");
    if (!box) {
        return false;
    }

    // The task top-level item
    const top = el(doc, "button", "b3-menu__item");
    top.setAttribute(INJECT_MARK, "1");
    top.appendChild(icon(doc, iconHref));
    top.appendChild(el(doc, "span", "b3-menu__label", topLabel));
    top.appendChild(icon(doc, "#iconRight", true));

    const subWrap = el(doc, "div", "b3-menu__submenu");
    const subBox = el(doc, "div", "b3-menu__items b3-menu__items--menu");
    for (const it of items) {
        const b = el(doc, "button", "b3-menu__item");
        b.setAttribute(SUB_MARK, "1");
        b.appendChild(icon(doc, it.icon || iconHref));
        b.appendChild(el(doc, "span", "b3-menu__label", it.label));
        b.addEventListener("click", (ev) => {
            ev.stopPropagation();
            closeMenus(doc);
            void Promise.resolve(it.click()).catch(() => undefined);
        });
        subBox.appendChild(b);
    }
    subWrap.appendChild(subBox);
    top.appendChild(subWrap);

    // ★ Insert **first**: appending lands at the menu bottom and measured off-viewport, invisible
    box.insertBefore(top, box.firstChild);
    box.insertBefore(el(doc, "button", "b3-menu__separator"), top.nextSibling);

    // ★ Expand the submenu ourselves: SiYuan's submenu doesn't use CSS; its own JS sets
    //   `display:block` + inline top/left (measured on device: display=none before hover,
    //   display=block after hover, style="top: 263px; left: 350px").
    //   We only get a data object, not its Menu instance, so we have to write this ourselves.
    subWrap.style.display = "none";
    const show = (): void => {
        const r = top.getBoundingClientRect();
        subWrap.style.display = "block";
        subWrap.style.top = `${Math.round(r.top)}px`;
        subWrap.style.left = `${Math.round(r.right)}px`;
        const w = subWrap.getBoundingClientRect().width;
        const vw = doc.defaultView?.innerWidth ?? 0;
        if (vw > 0 && r.right + w > vw) {
            subWrap.style.left = `${Math.round(r.left - w)}px`; // Doesn't fit on the right → flip left
        }
    };
    const hide = (): void => {
        subWrap.style.display = "none";
    };
    top.addEventListener("mouseenter", show);
    top.addEventListener("mouseleave", hide);
    subWrap.addEventListener("mouseleave", hide);
    return true;
}

/**
 * Inject direct items into the **document title icon menu** (no task submenu wrapper).
 *
 * Same reason as the block-icon menu: SiYuan 3.8.4's menu event arrives after render, so direct
 * `addItem` may only touch data and not the DOM; next tick injects an item into SiYuan's menu DOM,
 * using `data-quipulo-title-menu` for idempotency. Insert first so the menu doesn't overflow the viewport.
 */
export function injectTitleMenu(
    doc: Document,
    items: MenuItemLike[],
    iconHref = "iconQuipulo",
): boolean {
    if (items.length === 0) {
        return false;
    }
    const menu = visibleTopMenu(doc);
    if (!menu) {
        return false;
    }
    if (menu.querySelector(`[${TITLE_MENU_MARK}]`)) {
        return true;
    }
    const box = menu.querySelector(":scope > .b3-menu__items");
    if (!box) {
        return false;
    }
    for (const it of [...items].reverse()) {
        const b = el(doc, "button", "b3-menu__item");
        b.setAttribute(TITLE_MENU_MARK, "1");
        b.appendChild(icon(doc, it.icon || iconHref));
        b.appendChild(el(doc, "span", "b3-menu__label", it.label));
        b.addEventListener("click", (ev) => {
            ev.stopPropagation();
            closeMenus(doc);
            void Promise.resolve(it.click()).catch(() => undefined);
        });
        box.insertBefore(b, box.firstChild);
    }
    box.insertBefore(el(doc, "button", "b3-menu__separator"), box.children[items.length] ?? null);
    return true;
}
