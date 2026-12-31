// @vitest-environment happy-dom
import { enI18n, zhI18n } from "@quipulo/i18n";
import * as siyuan from "siyuan";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { openSettingsDialog } from "../../src/ui/settingsDialog";

interface CapturedItem {
    title: string;
    description?: string;
    createActionElement?: () => HTMLElement;
}

const captured = (siyuan as unknown as {
    __settingLog: { items: CapturedItem[]; opened: string[] };
}).__settingLog;

describe("plugin settings dialog i18n", () => {
    it("English: title, all settings, and descriptions are all English; no Chinese", async () => {
        captured.items.length = 0;
        captured.opened.length = 0;
        const toast = vi.fn();
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS }),
            save: async () => {},
            toast,
            i18n: enI18n,
        });
        expect(captured.opened).toEqual(["Quipulo settings"]);
        expect(captured.items.map(i => i.title)).toEqual([
            "Default task notebook", "Default parent document", "Allow agents to modify tasks", "Show reminders in SiYuan", "Desktop notifications", "Webhook URL",
        ]);
        expect(captured.items.map(i => i.description).join(" ")).not.toMatch(/[\u3400-\u9FFF]/);
    });

    it("Chinese default keeps Chinese labels", async () => {
        captured.items.length = 0;
        captured.opened.length = 0;
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS }),
            save: async () => {},
            toast: vi.fn(),
            i18n: zhI18n,
        });
        expect(captured.opened).toEqual(["结绳设置"]);
        expect(captured.items.map(i => i.title)).toEqual(["默认任务笔记本", "默认父文档", "允许 Agent 修改任务", "在思源里弹提醒", "桌面通知", "Webhook 地址"]);
    });

    it("default task notebook dropdown: lists open notebooks, echoes saved id, saves changes immediately", async () => {
        captured.items.length = 0;
        const saved: unknown[] = [];
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS, taskNotebookId: "NB_WORK" }),
            save: async (s) => { saved.push(s); },
            toast: vi.fn(),
            i18n: enI18n,
            notebooks: async () => [
                { id: "NB_TASK", name: "Tasks" },
                { id: "NB_WORK", name: "Work" },
            ],
        });
        const item = captured.items.find(i => i.title === "Default task notebook");
        expect(item?.description).toContain("New tasks go here by default");
        const select = item!.createActionElement!() as HTMLSelectElement;
        expect(select.getAttribute("data-quipulo-setting-task-notebook")).toBe("1");
        expect(select.value).toBe("NB_WORK");
        expect([...select.options].map(o => o.textContent)).toEqual(["Not selected", "Tasks", "Work"]);
        select.value = "NB_TASK";
        select.dispatchEvent(new Event("change"));
        await new Promise(r => setTimeout(r, 0));
        expect(saved[saved.length - 1]).toMatchObject({ taskNotebookId: "NB_TASK" });
    });

    it("default parent document dropdown: lists documents in the selected notebook and saves selection", async () => {
        captured.items.length = 0;
        const saved: unknown[] = [];
        const docs = vi.fn(async (nb: string) => nb === "NB_TASK"
            ? [{ id: "DOC1", title: "Project", hpath: "/Project" }, { id: "DOC2", title: "Plan", hpath: "/Project/Plan" }]
            : [{ id: "W1", title: "Work doc", hpath: "/Work doc" }]);
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS, taskNotebookId: "NB_TASK" }),
            save: async (s) => { saved.push({ ...s }); },
            toast: vi.fn(),
            i18n: enI18n,
            notebooks: async () => [{ id: "NB_TASK", name: "Tasks" }, { id: "NB_WORK", name: "Work" }],
            documents: docs,
        });
        const parentItem = captured.items.find(i => i.title === "Default parent document");
        expect(parentItem).toBeTruthy();
        const parentSelect = parentItem!.createActionElement!() as HTMLSelectElement;
        expect([...parentSelect.options].map(o => o.textContent)).toEqual(["Notebook root", "/Project", "/Project/Plan"]);
        parentSelect.value = "DOC2";
        parentSelect.dispatchEvent(new Event("change"));
        await new Promise(r => setTimeout(r, 0));
        expect(saved[saved.length - 1]).toMatchObject({ taskParentDocId: "DOC2" });

        const notebookItem = captured.items.find(i => i.title === "Default task notebook")!;
        const notebookSelect = notebookItem.createActionElement!() as HTMLSelectElement;
        notebookSelect.value = "NB_WORK";
        notebookSelect.dispatchEvent(new Event("change"));
        await new Promise(r => setTimeout(r, 10));
        expect(docs).toHaveBeenCalledWith("NB_WORK");
        expect(saved[saved.length - 1]).toMatchObject({ taskNotebookId: "NB_WORK", taskParentDocId: "" });
        expect([...parentSelect.options].map(o => o.textContent)).toEqual(["Notebook root", "/Work doc"]);
    });

    it("saved parent document missing from notebook documents: shows a missing option instead of silently clearing", async () => {
        captured.items.length = 0;
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS, taskNotebookId: "NB_TASK", taskParentDocId: "GONE_DOC" }),
            save: async () => {},
            toast: vi.fn(),
            i18n: enI18n,
            notebooks: async () => [{ id: "NB_TASK", name: "Tasks" }],
            documents: async () => [{ id: "DOC1", title: "Project", hpath: "/Project" }],
        });
        const parentItem = captured.items.find(i => i.title === "Default parent document")!;
        const parentSelect = parentItem.createActionElement!() as HTMLSelectElement;
        expect(parentSelect.value).toBe("GONE_DOC");
        expect([...parentSelect.options].map(o => o.textContent)).toContain("Deleted or unavailable (choose again)");
    });

    it("saved notebook missing from open list: shows a closed/deleted option instead of silently clearing", async () => {
        captured.items.length = 0;
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS, taskNotebookId: "GONE" }),
            save: async () => {},
            toast: vi.fn(),
            i18n: enI18n,
            notebooks: async () => [{ id: "NB_TASK", name: "Tasks" }],
        });
        const select = captured.items[0].createActionElement!() as HTMLSelectElement;
        expect(select.value).toBe("GONE");
        expect([...select.options].map(o => o.textContent)).toContain("Closed or deleted (choose again)");
    });
});

describe("agent write access setting", () => {
    it("defaults off and saves immediately when enabled", async () => {
        captured.items.length = 0;
        const saved: unknown[] = [];
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS }),
            save: async (s) => { saved.push({ ...s }); },
            toast: vi.fn(),
            i18n: enI18n,
        });
        const item = captured.items.find(i => i.title === "Allow agents to modify tasks")!;
        const checkbox = item.createActionElement!() as HTMLInputElement;
        expect(checkbox.getAttribute("data-quipulo-setting-agent-writes")).toBe("1");
        expect(checkbox.checked).toBe(false);
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event("change"));
        await new Promise(r => setTimeout(r, 0));
        expect(saved[saved.length - 1]).toMatchObject({ agentAllowWrites: true });
        expect(item.description).toContain("write tools");
    });

    it("reflects an already enabled setting", async () => {
        captured.items.length = 0;
        await openSettingsDialog({
            load: async () => ({ ...DEFAULT_SETTINGS, agentAllowWrites: true }),
            save: async () => {},
            toast: vi.fn(),
            i18n: enI18n,
        });
        const item = captured.items.find(i => i.title === "Allow agents to modify tasks")!;
        const checkbox = item.createActionElement!() as HTMLInputElement;
        expect(checkbox.checked).toBe(true);
    });
});

describe("desktop notification setting", () => {
    it("defaults off and requests permission inside the enabling toggle", async () => {
        captured.items.length = 0;
        const requestPermission = vi.fn(async () => "granted" as const);
        const original = Object.getOwnPropertyDescriptor(window, "Notification");
        Object.defineProperty(window, "Notification", {
            configurable: true,
            value: { permission: "default", requestPermission },
        });
        try {
            const saved: unknown[] = [];
            const toast = vi.fn();
            await openSettingsDialog({
                load: async () => ({ ...DEFAULT_SETTINGS }),
                save: async (s) => { saved.push(s); },
                toast,
                i18n: enI18n,
            });
            const item = captured.items.find(i => i.title === "Desktop notifications")!;
            const checkbox = item.createActionElement!() as HTMLInputElement;
            expect(checkbox.checked).toBe(false);
            checkbox.checked = true;
            checkbox.dispatchEvent(new Event("change"));
            await new Promise(r => setTimeout(r, 0));
            expect(requestPermission).toHaveBeenCalledTimes(1);
            expect(saved[saved.length - 1]).toMatchObject({ desktop: true });
            expect(toast).toHaveBeenCalledWith("Desktop notification permission granted");
        } finally {
            if (original) {
                Object.defineProperty(window, "Notification", original);
            } else {
                delete (window as unknown as { Notification?: unknown }).Notification;
            }
        }
    });
});
