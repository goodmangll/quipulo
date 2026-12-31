import type { MenuItemLike } from "@quipulo/ui/panel/blockMenu";
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { INJECT_MARK, injectTaskMenu, injectTitleMenu, TITLE_MENU_MARK } from "../../src/ui/blockMenuDom";

const ITEMS: MenuItemLike[] = [
    { icon: "iconQuipulo", label: "Today", click: () => undefined },
    { icon: "iconQuipulo", label: "Remove task status", click: () => undefined },
];

/** href of every `<use>` in the menu — whether icons render depends entirely on it */
function iconHrefs(): string[] {
    return [...document.querySelectorAll("[data-quipulo-menu] use, [data-quipulo-menu-item] use")]
        .map(n => n.getAttribute("xlink:href") ?? n.getAttribute("href") ?? "");
}

function buildMenu(hidden = false): HTMLElement {
    document.body.innerHTML = "";
    // On device these two symbols are injected into the document by plugin.ts / SiYuan itself; replicate that here
    // so we can verify <use> actually resolves (one missing id is a 0×0 blank render)
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = "<symbol id=\"iconQuipulo\" viewBox=\"0 0 32 32\"><rect width=\"32\" height=\"32\"/></symbol>"
        + "<symbol id=\"iconRight\" viewBox=\"0 0 32 32\"><rect width=\"32\" height=\"32\"/></symbol>";
    document.body.appendChild(svg);
    const m = document.createElement("div");
    m.className = `b3-menu${hidden ? " fn__none" : ""}`;
    const box = document.createElement("div");
    box.className = "b3-menu__items";
    const it = document.createElement("button");
    it.className = "b3-menu__item";
    it.innerHTML = "<span class=\"b3-menu__label\">Convert</span>";
    box.appendChild(it);
    m.appendChild(box);
    document.body.appendChild(m);
    return m;
}

beforeEach(() => { document.body.innerHTML = ""; });
describe("block-icon menu injection (SiYuan 3.8.4 click-blockicon fires after render)", () => {
    it("injects the Tasks submenu into the visible menu with its submenu items", () => {
        buildMenu();
        expect(injectTaskMenu(document, ITEMS, "iconQuipulo")).toBe(true);
        const top = document.querySelector(`[${INJECT_MARK}]`);
        expect(top?.querySelector(".b3-menu__label")?.textContent).toBe("Tasks");
        const subs = [...document.querySelectorAll("[data-quipulo-menu-item] .b3-menu__label")]
            .map(n => n.textContent);
        expect(subs).toEqual(["Today", "Remove task status"]);
    });

    it("idempotent: injecting twice yields one copy (otherwise repeated clicks pile up)", () => {
        buildMenu();
        injectTaskMenu(document, ITEMS, "iconQuipulo");
        injectTaskMenu(document, ITEMS, "iconQuipulo");
        expect(document.querySelectorAll(`[${INJECT_MARK}]`)).toHaveLength(1);
    });

    it("hidden menu is skipped (that's SiYuan's leftover #commonMenu shell)", () => {
        buildMenu(true);
        expect(injectTaskMenu(document, ITEMS, "iconQuipulo")).toBe(false);
        expect(document.querySelector(`[${INJECT_MARK}]`)).toBeNull();
    });

    it("no menu / no items returns false quietly, no throw", () => {
        document.body.innerHTML = "";
        expect(injectTaskMenu(document, ITEMS, "iconQuipulo")).toBe(false);
        buildMenu();
        expect(injectTaskMenu(document, [], "iconQuipulo")).toBe(false);
    });

    it("clicking a submenu item calls its action and collapses the menu", async () => {
        const clicked: string[] = [];
        const items: MenuItemLike[] = [
            { icon: "i", label: "Today", click: () => { clicked.push("Today"); } },
        ];
        const m = buildMenu();
        injectTaskMenu(document, items, "iconQuipulo");
        const sub = document.querySelector("[data-quipulo-menu-item]") as HTMLButtonElement;
        sub.click();
        await Promise.resolve();
        expect(clicked).toEqual(["Today"]);
        expect(m.classList.contains("fn__none")).toBe(true);
    });

    it("★ icon href must point to an **in-document symbol** (missing # causes a 0×0 blank render)", () => {
        buildMenu();
        injectTaskMenu(document, ITEMS, "iconQuipulo");
        const hrefs = iconHrefs();
        expect(hrefs.length).toBeGreaterThan(0);
        // Device evidence: without #, <use> getBBox() returns 0x0 — blank icon
        for (const h of hrefs) {
            expect(h.startsWith("#")).toBe(true);
        }
        // And these ids must actually resolve in the document (otherwise it still won't draw)
        for (const h of hrefs) {
            if (h.startsWith("#")) {
                expect(document.getElementById(h.slice(1))).not.toBeNull();
            }
        }
    });

    it("async action exceptions don't bubble out to SiYuan", async () => {
        const items: MenuItemLike[] = [
            { icon: "i", label: "Boom", click: async () => { throw new Error("boom"); } },
        ];
        buildMenu();
        injectTaskMenu(document, items, "iconQuipulo");
        const sub = document.querySelector("[data-quipulo-menu-item]") as HTMLButtonElement;
        expect(() => sub.click()).not.toThrow();
        await new Promise(r => setTimeout(r, 0));
    });

    it("★ inserted **first** (appending lands at the menu bottom and overflows the viewport)", () => {
        const m = buildMenu();
        injectTaskMenu(document, ITEMS, "iconQuipulo");
        const box = m.querySelector(":scope > .b3-menu__items")!;
        expect(box.firstElementChild!.getAttribute(INJECT_MARK)).toBe("1");
        expect(box.children[1].className).toContain("b3-menu__separator");
        // SiYuan's own item is still there, not displaced
        expect([...box.querySelectorAll(".b3-menu__label")].map(n => n.textContent))
            .toContain("Convert");
    });

    it("★ submenu expands manually (SiYuan uses its own JS for display + position, not CSS)", () => {
        buildMenu();
        injectTaskMenu(document, ITEMS, "iconQuipulo");
        const sub = document.querySelector("[data-quipulo-menu] .b3-menu__submenu") as HTMLElement;
        expect(sub.style.display).toBe("none");
        document.querySelector(`[${INJECT_MARK}]`)!
            .dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
        expect(sub.style.display).toBe("block");
        expect(sub.style.top).toMatch(/px$/);
        expect(sub.style.left).toMatch(/px$/);
        document.querySelector(`[${INJECT_MARK}]`)!
            .dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
        expect(sub.style.display).toBe("none");
    });
});

describe("block-icon menu top label is localizable", () => {
    it("when topLabel is passed, top-level and submenu items use the caller's localized text", () => {
        buildMenu();
        expect(injectTaskMenu(document, [{ icon: "iconQuipulo", label: "Today", click: () => undefined }], "iconQuipulo", "Task")).toBe(true);
        expect(document.querySelector(`[${INJECT_MARK}] .b3-menu__label`)?.textContent).toBe("Task");
        expect(document.querySelector("[data-quipulo-menu-item] .b3-menu__label")?.textContent).toBe("Today");
    });
});

describe("document title icon menu injects direct items", () => {
    it("inserts direct items first + separator + icon href points to document symbol", () => {
        const m = buildMenu();
        expect(injectTitleMenu(document, [{ icon: "iconQuipulo", label: "Convert to task", click: () => undefined }])).toBe(true);
        const item = m.querySelector(`[${TITLE_MENU_MARK}]`) as HTMLElement;
        expect(item).not.toBeNull();
        expect(item.querySelector(".b3-menu__label")?.textContent).toBe("Convert to task");
        expect(item.querySelector("use")?.getAttribute("xlink:href")).toBe("#iconQuipulo");
        const box = m.querySelector(":scope > .b3-menu__items")!;
        expect(box.firstElementChild?.getAttribute(TITLE_MENU_MARK)).toBe("1");
        expect(box.children[1].className).toContain("b3-menu__separator");
    });

    it("idempotent / hidden menu skipped / click closes menu and runs asynchronously", async () => {
        const m = buildMenu();
        const clicked: string[] = [];
        injectTitleMenu(document, [{ icon: "iconQuipulo", label: "Convert to task", click: () => { clicked.push("ok"); } }]);
        injectTitleMenu(document, [{ icon: "iconQuipulo", label: "Convert to task", click: () => { clicked.push("ok"); } }]);
        expect(document.querySelectorAll(`[${TITLE_MENU_MARK}]`)).toHaveLength(1);
        (document.querySelector(`[${TITLE_MENU_MARK}]`) as HTMLElement).click();
        await Promise.resolve();
        expect(clicked).toEqual(["ok"]);
        expect(m.classList.contains("fn__none")).toBe(true);

        document.body.innerHTML = "";
        buildMenu(true);
        expect(injectTitleMenu(document, [{ icon: "i", label: "x", click: () => undefined }])).toBe(false);
        document.body.innerHTML = "";
        expect(injectTitleMenu(document, [{ icon: "i", label: "x", click: () => undefined }])).toBe(false);
        expect(injectTitleMenu(document, [], "iconQuipulo")).toBe(false);
    });
});
