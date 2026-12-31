// @vitest-environment happy-dom
import { enI18n, zhI18n } from "@quipulo/i18n";
import { describe, expect, it, vi } from "vitest";
import { bindTitleIconMenu } from "../../src/plugin/titleMenu";

function buildMenu(): HTMLElement {
    document.body.innerHTML = "";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = "<symbol id=\"iconQuipulo\" viewBox=\"0 0 32 32\"><rect width=\"32\" height=\"32\"/></symbol>";
    document.body.appendChild(svg);
    const menu = document.createElement("div");
    menu.className = "b3-menu";
    const box = document.createElement("div");
    box.className = "b3-menu__items";
    const native = document.createElement("button");
    native.className = "b3-menu__item";
    native.innerHTML = "<span class=\"b3-menu__label\">Copy</span>";
    box.appendChild(native);
    menu.appendChild(box);
    document.body.appendChild(menu);
    return menu;
}

function bind() {
    const handlers = new Map<string, (e: CustomEvent) => void>();
    const markAsTask = vi.fn(async () => undefined);
    const demoteTask = vi.fn(async () => undefined);
    let task = false;
    bindTitleIconMenu({
        on: (type, fn) => { handlers.set(type, fn); },
    }, {
        i18n: zhI18n,
        isTask: () => task,
        markAsTask,
        demoteTask,
        doc: document,
        schedule: (fn) => { fn(); },
    });
    const fire = (detail: unknown): void => {
        handlers.get("click-editortitleicon")?.(new CustomEvent("click-editortitleicon", { detail }));
    };
    return { fire, markAsTask, demoteTask, setTask: (v: boolean) => { task = v; } };
}

describe("title icon menu binding", () => {
    it("non-task document title icon click → menu shows \"Convert to task\", click calls markAsTask(id, element)", async () => {
        const m = buildMenu();
        const { fire, markAsTask } = bind();
        const protyleEl = document.createElement("div");
        fire({ protyle: { element: protyleEl, block: { rootID: "DOC1" } } });
        const item = m.querySelector("[data-quipulo-title-menu]") as HTMLElement;
        expect(item).not.toBeNull();
        expect(item.querySelector(".b3-menu__label")?.textContent).toBe("转为任务");
        item.click();
        await Promise.resolve();
        expect(markAsTask).toHaveBeenCalledWith("DOC1", protyleEl);
        expect(m.classList.contains("fn__none")).toBe(true);
    });

    it("task document → shows \"Remove task status\" and calls demoteTask; no document id means no injection", async () => {
        const m = buildMenu();
        const { fire, setTask, demoteTask } = bind();
        setTask(true);
        const protyleEl = document.createElement("div");
        fire({ protyle: { element: protyleEl, block: { rootID: "DOC1" } } });
        const item = m.querySelector("[data-quipulo-title-menu]") as HTMLElement;
        expect(item.querySelector(".b3-menu__label")?.textContent).toBe("不再作为任务");
        item.click();
        await Promise.resolve();
        expect(demoteTask).toHaveBeenCalledWith("DOC1", protyleEl);

        const m3 = buildMenu();
        setTask(false);
        fire({ protyle: { block: {} } });
        expect(m3.querySelector("[data-quipulo-title-menu]")).toBeNull();
    });

    it("fallback: with rootID missing, take document id from protyle.block.id / data.id; English label works", async () => {
        const m = buildMenu();
        const markAsTask = vi.fn(async () => undefined);
        const handlers = new Map<string, (e: CustomEvent) => void>();
        bindTitleIconMenu({ on: (type, fn) => { handlers.set(type, fn); } }, {
            i18n: enI18n,
            isTask: () => false,
            markAsTask,
            doc: document,
            schedule: (fn) => { fn(); },
        });
        handlers.get("click-editortitleicon")?.(new CustomEvent("click-editortitleicon", {
            detail: { protyle: { block: { id: "DOC2" } } },
        }));
        const item = m.querySelector("[data-quipulo-title-menu]") as HTMLElement;
        expect(item.querySelector(".b3-menu__label")?.textContent).toBe("Convert to task");
    });
});
