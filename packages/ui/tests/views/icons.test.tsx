// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VIEW_TABS } from "../../src/views/host";
import { Icon } from "../../src/views/icons";

/** Theme icon font is a bunch of <symbol>s SiYuan injects into document at runtime; tests place one manually */
function giveThemeIcon(...names: string[]): void {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("data-test-theme-icons", "1");
    for (const n of names) {
        const sym = document.createElementNS("http://www.w3.org/2000/svg", "symbol");
        sym.id = n;
        svg.appendChild(sym);
    }
    document.body.appendChild(svg);
}

afterEach(() => {
    cleanup();
    document.querySelector("[data-test-theme-icons]")?.remove();
});

describe("Icon: theme icon font first, custom-drawn only when missing from theme", () => {
    it("name exists in theme → reference with <use> (not drawing our own)", () => {
        giveThemeIcon("iconInbox");
        render(<Icon name="iconInbox" />);
        expect(document.querySelector("use")?.getAttribute("href")).toBe("#iconInbox");
        expect(document.querySelector("svg path, svg rect, svg circle")).toBeNull();
    });

    it("missing from theme → no empty icon box, keep equal-width slot for alignment", () => {
        render(<Icon name="iconInbox" />); // no symbol provided
        expect(document.querySelector("svg")).toBeNull();
        expect(document.querySelector("[data-quipulo-icon-missing]")).not.toBeNull();
    });

    it("custom-drawn icons don't depend on theme and draw at any time", () => {
        for (const name of ["quipuloToday", "quipuloTomorrow", "quipuloNext7", "quipuloStats"]) {
            render(<Icon name={name} />);
            expect(document.querySelector("svg path, svg rect, svg circle"), name).not.toBeNull();
            expect(document.querySelector("use"), name).toBeNull();
            cleanup();
        }
    });

    it("typo'd name doesn't throw, degrades to placeholder (otherwise invisible hole)", () => {
        render(<Icon name="quipuloNotAnIcon" />);
        expect(document.querySelector("svg")).toBeNull();
        expect(document.querySelector("[data-quipulo-icon-missing]")).not.toBeNull();
    });

    it("custom-drawn icons must put fill/stroke in **inline styles**", () => {
        // seen on device: SiYuan has global `svg { fill: currentcolor }` (and `.protyle-icon > svg`
        // variants). CSS rules outrank presentation attributes — `fill="none"` on <svg>
        // **does nothing**, children all get filled (calendar becomes a solid square).
        // theme icons unaffected because <symbol> referenced by `<use>` lives in shadow tree, selectors can't reach it.
        // so custom-drawn set must rely on inline styles (they beat anything except !important).
        render(<Icon name="quipuloToday" />);
        const svg = document.querySelector("svg") as SVGSVGElement;
        expect(svg.style.fill).toBe("none");
        expect(svg.style.stroke).toBe("currentColor");
        // solid dots must override back themselves, otherwise inheriting none makes them hollow
        const dot = document.querySelector("circle") as SVGElement;
        expect(dot.style.fill).toBe("currentColor");
        expect(dot.style.stroke).toBe("none");
    });
});

describe("navigation icon config guard", () => {
    it("every view has an icon and all are unique (duplicates = wasted icon, indistinguishable)", () => {
        for (const t of VIEW_TABS) {
            expect(typeof t.icon, t.id).toBe("string");
            expect(t.icon.length, t.id).toBeGreaterThan(0);
        }
        expect(new Set(VIEW_TABS.map(t => t.icon)).size).toBe(VIEW_TABS.length);
    });

    it("theme icon names must start with icon (convention: everything else uses custom table)", () => {
        // blocks 'writing a custom-drawn name as iconXxx that theme lacks' — would silently become placeholder.
        for (const t of VIEW_TABS) {
            if (t.icon.startsWith("icon")) {
                continue;
            }
            render(<Icon name={t.icon} />);
            expect(document.querySelector("svg"), t.icon).not.toBeNull();
            cleanup();
        }
    });
});
