import type { ViewId } from "../../src/views/host";
import type { NavDockHost } from "../../src/views/NavDock";
import type { ViewCounts } from "../../src/views/viewNav";
// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavDock } from "../../src/views/NavDock";
import { createViewNav } from "../../src/views/viewNav";

afterEach(cleanup);

const COUNTS: ViewCounts = { today: 2, tomorrow: 1, next7: 3, inbox: 1, all: 5, done: 4 };

function makeHost(over: Partial<NavDockHost> = {}) {
    const viewNav = createViewNav("today");
    const selectView = vi.fn((view: ViewId) => {
        viewNav.setView(view);
    });
    const host: NavDockHost = {
        today: () => "20260926",
        counts: vi.fn(async () => ({ ...COUNTS })),
        currentView: () => viewNav.current(),
        subscribeView: fn => viewNav.subscribe(fn),
        selectView,
        currentCounts: () => viewNav.counts(),
        subscribeCounts: fn => viewNav.subscribeCounts(fn),
        subscribe: vi.fn(() => () => {}),
        ...over,
    };
    return { host, viewNav, selectView };
}

function navItems(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>(".quipulo-nav-dock [data-quipulo-nav]")];
}

function navButton(label: string): HTMLElement {
    const item = navItems().find(e => e.textContent?.trim().startsWith(label));
    if (!item) {
        throw new Error(`Navigation item not found: "${label}"`);
    }
    return item;
}

describe("NavDock · left dock navigation", () => {
    it("all 10 nav items render an icon (broken wiring would make them all placeholders)", () => {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("data-test-theme-icons", "1");
        for (const n of ["iconInbox", "iconList", "iconCheck", "iconBoard", "iconCalendar", "iconLayoutGrid"]) {
            const sym = document.createElementNS("http://www.w3.org/2000/svg", "symbol");
            sym.id = n;
            svg.appendChild(sym);
        }
        document.body.appendChild(svg);
        try {
            const { host } = makeHost();
            render(<NavDock host={host} />);
            const items = navItems();
            expect(items).toHaveLength(10);
            expect(items.filter(e => e.querySelector("svg")).length).toBe(10);
            expect(document.querySelectorAll(".quipulo-nav-dock [data-quipulo-icon-missing]").length).toBe(0);
        } finally {
            svg.remove();
        }
    });

    it("shows counts and current view; clicking item hands selection to host and syncs highlight", async () => {
        const { host, selectView } = makeHost();
        render(<NavDock host={host} />);

        await waitFor(() => expect(navButton("Today").textContent).toContain("2"));
        expect(navButton("Completed").textContent).toContain("4");
        expect(navButton("Today").getAttribute("aria-current")).toBe("page");

        await act(async () => {
            navButton("Board").click();
        });
        expect(selectView).toHaveBeenCalledWith("board");
        expect(navButton("Board").getAttribute("aria-current")).toBe("page");
        expect(navButton("Today").getAttribute("aria-current")).toBeNull();
    });

    it("counts published by Tab take precedence over dock's own stale fetch", async () => {
        let resolveCounts!: (counts: ViewCounts) => void;
        const pending = new Promise<ViewCounts>((resolve) => { resolveCounts = resolve; });
        const { host, viewNav } = makeHost({
            counts: vi.fn(async () => pending),
        });
        render(<NavDock host={host} />);

        // Tab already published counts including optimistic updates
        await act(async () => {
            viewNav.setCounts({ ...COUNTS, done: 9 });
        });
        await waitFor(() => expect(navButton("Completed").textContent).toContain("9"));

        // dock's own fallback query arrives now with stale snapshot and must not overwrite
        await act(async () => {
            resolveCounts({ ...COUNTS, done: 1 });
            await Promise.resolve();
        });
        expect(navButton("Completed").textContent).toContain("9");
    });

    it("repeated publication of same counts by Tab also invalidates in-flight fallback query", async () => {
        let triggerChange!: () => void;
        const resolvers: ((counts: ViewCounts) => void)[] = [];
        const { host, viewNav } = makeHost({
            counts: vi.fn(async () => new Promise<ViewCounts>((resolve) => { resolvers.push(resolve); })),
            subscribe: (cb) => {
                triggerChange = cb;
                return () => {};
            },
        });
        render(<NavDock host={host} />);

        // Tab publishes counts with optimistic values; later task change triggers dock fallback query
        await act(async () => {
            viewNav.setCounts({ ...COUNTS, done: 9 });
        });
        await act(async () => {
            triggerChange();
        });
        expect(resolvers).toHaveLength(2);

        // Tab re-renders and publishes same counts (values unchanged, but fallback query must still be invalidated)
        await act(async () => {
            viewNav.setCounts({ ...COUNTS, done: 9 });
        });
        await act(async () => {
            resolvers[0]({ ...COUNTS, done: 1 });
            resolvers[1]({ ...COUNTS, done: 1 });
            await Promise.resolve();
        });
        expect(navButton("Completed").textContent).toContain("9");
    });
});
