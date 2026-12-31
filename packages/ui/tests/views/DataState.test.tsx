// @vitest-environment happy-dom
import type { ViewHost } from "../../src/views/host";
import { enI18n } from "@quipulo/i18n";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../src/i18n/context";
import { Stats } from "../../src/views/Stats";
import { TabApp } from "../../src/views/TabApp";

afterEach(cleanup);

describe("unified loading / error retry state", () => {
    it("TabApp: store load failure shows retry; retry restores list", async () => {
        let fail = true;
        const tasks = [{
            id: "T1", title: "Task", due: "20261012", start: null, day: "20261012",
            priority: "none" as const, list: "", repeat: null, hasReminder: false,
            path: "/Task", done: null, pinned: false, tags: [], isToday: true, overdue: false,
        }];
        const host = {
            today: () => "20261012",
            nowStamp: () => "202610121000",
            loadWithCounts: vi.fn(async () => {
                if (fail) {
                    fail = false;
                    throw new Error("offline");
                }
                return { tasks, counts: { today: 1, tomorrow: 0, next7: 1, inbox: 0, all: 1, done: 0 } };
            }),
            counts: vi.fn(async () => ({})),
            lists: vi.fn(async () => []),
            trends: vi.fn(async () => ({ created: [], done: [] })),
            distributions: vi.fn(async () => ({ byList: [], byPriority: [] })),
            toggleDone: vi.fn(async () => {}),
            setPin: vi.fn(async () => {}),
            setAbandon: vi.fn(async () => {}),
            openBlock: vi.fn(),
            openDetail: vi.fn(),
            setDue: vi.fn(async () => {}),
            setRange: vi.fn(async () => {}),
            setPriority: vi.fn(async () => {}),
            setList: vi.fn(async () => {}),
            setRepeat: vi.fn(async () => {}),
            createTask: vi.fn(async () => null),
            childTasks: vi.fn(async () => []),
            addSubTask: vi.fn(async () => {}),
            linkToParent: vi.fn(async () => {}),
            detach: vi.fn(async () => {}),
            renameTask: vi.fn(async () => {}),
            setTags: vi.fn(async () => {}),
            attrsOf: vi.fn(async () => ({})),
            body: vi.fn(async () => []),
            appendBody: vi.fn(async () => {}),
            updateBody: vi.fn(async () => {}),
            removeBody: vi.fn(async () => {}),
            insertBodyAfter: vi.fn(async () => null),
            insertBodyFirst: vi.fn(async () => null),
            moveBody: vi.fn(async () => {}),
            removeTask: vi.fn(async () => {}),
            toast: vi.fn(),
        } as unknown as ViewHost;
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(document.querySelector("[data-quipulo-state='error']")).not.toBeNull());
        expect(document.querySelector("[data-quipulo-state='error']")?.textContent).toContain("offline");
        fireEvent.click(document.querySelector("[data-quipulo-retry='1']")!);
        await waitFor(() => expect(document.body.textContent).toContain("Task"));
    });

    it("Stats: loading shows loading, failure shows error and allows retry", async () => {
        let fail = true;
        const host = {
            trends: vi.fn(async () => {
                if (fail) {
                    fail = false;
                    throw new Error("stats down");
                }
                return { created: [], done: [] };
            }),
            distributions: vi.fn(async () => ({ byList: [], byPriority: [] })),
        } as unknown as ViewHost;
        render(<Stats today="20261012" host={host} />);
        await waitFor(() => expect(document.querySelector("[data-quipulo-state='error']")).not.toBeNull());
        expect(document.querySelector("[data-quipulo-state='error']")?.textContent).toContain("stats down");
        fireEvent.click(document.querySelector("[data-quipulo-retry='1']")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-stats='1']")).not.toBeNull());
    });
});

describe("Stats refresh and localization", () => {
    it("refetches when refreshKey changes and localizes the empty-list bucket", async () => {
        const host = {
            trends: vi.fn(async () => ({ created: [], done: [] })),
            distributions: vi.fn(async () => ({ byList: [{ name: "收件箱", c: 2 }], byPriority: [] })),
        } as unknown as ViewHost;
        const { rerender } = render(
            <I18nProvider value={enI18n}>
                <Stats today="20261012" host={host} refreshKey={0} />
            </I18nProvider>,
        );
        await waitFor(() => expect(host.trends).toHaveBeenCalledTimes(1));
        expect(document.body.textContent).toContain("Inbox");
        expect(document.body.textContent).not.toContain("收件箱");
        rerender(
            <I18nProvider value={enI18n}>
                <Stats today="20261012" host={host} refreshKey={1} />
            </I18nProvider>,
        );
        await waitFor(() => expect(host.trends).toHaveBeenCalledTimes(2));
    });
});
