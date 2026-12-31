/**
 * Settings dialog.
 *
 * Uses SiYuan's native `Setting` class, looks the same as built-in plugin settings.
 * Default task location (notebook + optional parent document), Agent write access, and notification options.
 * **No filler settings to pad the dialog**.
 */

import type { I18n } from "@quipulo/i18n";
import type { TaskDocOption, TaskNotebook } from "@quipulo/ui/views/host";
import type { QuipuloSettings } from "../settings";
import { zhI18n } from "@quipulo/i18n";
import { notebookOptionLabel } from "@quipulo/ui/views/notebookDisplay";
import { Setting } from "siyuan";
import { PluginFileError } from "../api/settings";
import { DEFAULT_SETTINGS } from "../settings";

export interface SettingsHost {
    load: () => Promise<QuipuloSettings>;
    save: (s: QuipuloSettings) => Promise<void>;
    toast: (message: string) => void;
    /** Current locale; defaults to Chinese when omitted */
    i18n?: I18n;
    /** Available open notebooks (for the default task notebook setting) */
    notebooks?: () => Promise<TaskNotebook[]>;
    /** Documents in a notebook (for the optional default parent document setting) */
    documents?: (notebookId: string) => Promise<TaskDocOption[]>;
}

function checkbox(checked: boolean, onChange: (v: boolean) => void): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.style.cssText = "width:16px;height:16px;cursor:pointer";
    input.addEventListener("change", () => onChange(input.checked));
    return input;
}

function selectInput(
    value: string,
    options: { value: string; label: string }[],
    ariaLabel: string,
    onChange: (v: string) => void,
    dataAttr: string,
): HTMLElement {
    const select = document.createElement("select");
    select.className = "b3-select";
    select.setAttribute("aria-label", ariaLabel);
    select.setAttribute(dataAttr, "1");
    for (const o of options) {
        const opt = document.createElement("option");
        opt.value = o.value;
        opt.textContent = o.label;
        select.appendChild(opt);
    }
    select.value = options.some(o => o.value === value) ? value : "";
    select.addEventListener("change", () => onChange(select.value));
    return select;
}

function replaceSelectOptions(
    select: HTMLSelectElement,
    options: { value: string; label: string }[],
    selected: string,
): void {
    select.replaceChildren();
    for (const o of options) {
        const opt = document.createElement("option");
        opt.value = o.value;
        opt.textContent = o.label;
        select.appendChild(opt);
    }
    select.value = options.some(o => o.value === selected) ? selected : "";
}

function textInput(value: string, placeholder: string, onInput: (v: string) => void): HTMLElement {
    const input = document.createElement("input");
    input.className = "b3-text-field fn__flex-1";
    input.value = value;
    input.placeholder = placeholder;
    input.addEventListener("input", () => onInput(input.value));
    return input;
}

/** Open settings. Changes **save immediately** (same as task editor, no "Save" button) */
export async function openSettingsDialog(host: SettingsHost): Promise<void> {
    const i18n = host.i18n ?? zhI18n;
    const { t } = i18n;
    const [loaded, notebooks] = await Promise.all([
        host.load(),
        host.notebooks ? host.notebooks().catch(() => []) : Promise.resolve([]),
    ]);
    const s: QuipuloSettings = { ...DEFAULT_SETTINGS, ...loaded };
    const persist = async (): Promise<void> => {
        try {
            await host.save(s);
        } catch (e) {
            const detail = e instanceof PluginFileError
                ? (e.detail || t(e.code === "save-failed" ? "error.file.saveFailed" : "error.file.writeFailed"))
                : ((e as Error)?.message ?? "");
            host.toast(t("settings.saveFailed", { detail }));
        }
    };

    const setting = new Setting({ confirmCallback: () => { void persist(); } });

    const notebookOptions: { value: string; label: string }[] = [
        { value: "", label: t("settings.taskNotebookUnset") },
        ...notebooks.map(n => ({ value: n.id, label: notebookOptionLabel(n) })),
    ];
    const savedNotebook = (s.taskNotebookId ?? "").trim();
    if (savedNotebook && !notebooks.some(n => n.id === savedNotebook)) {
        notebookOptions.push({ value: savedNotebook, label: t("settings.taskNotebookMissing") });
    }

    const docCache = new Map<string, TaskDocOption[]>();
    const loadDocs = async (notebookId: string): Promise<TaskDocOption[]> => {
        if (!notebookId || !host.documents) {
            return [];
        }
        const cached = docCache.get(notebookId);
        if (cached) {
            return cached;
        }
        const docs = await host.documents(notebookId).catch(() => []);
        docCache.set(notebookId, docs);
        return docs;
    };
    const initialDocs: TaskDocOption[] = await loadDocs(savedNotebook);

    const parentSelect = document.createElement("select");
    parentSelect.className = "b3-select";
    parentSelect.setAttribute("aria-label", t("settings.taskParentAria"));
    parentSelect.setAttribute("data-quipulo-setting-task-parent", "1");
    const fillParentOptions = (docs: TaskDocOption[], selected: string): void => {
        const options = [
            { value: "", label: t("settings.taskParentNone") },
            ...docs.map(d => ({ value: d.id, label: d.hpath })),
        ];
        if (selected && !options.some(o => o.value === selected)) {
            options.push({ value: selected, label: t("settings.taskParentMissing") });
        }
        replaceSelectOptions(parentSelect, options, selected);
    };
    fillParentOptions(initialDocs, (s.taskParentDocId ?? "").trim());
    parentSelect.addEventListener("change", () => {
        s.taskParentDocId = parentSelect.value;
        void persist();
    });

    let loadSeq = 0;
    const refreshParentOptions = async (notebookId: string, selected: string): Promise<void> => {
        const seq = ++loadSeq;
        fillParentOptions([], selected);
        const docs = await loadDocs(notebookId);
        if (seq !== loadSeq) {
            return;
        }
        fillParentOptions(docs, selected);
    };

    const notebookSelect = selectInput(
        savedNotebook,
        notebookOptions,
        t("settings.taskNotebookAria"),
        (v) => {
            s.taskNotebookId = v;
            s.taskParentDocId = "";
            void persist();
            void refreshParentOptions(v, "");
        },
        "data-quipulo-setting-task-notebook",
    );

    setting.addItem({
        title: t("settings.taskNotebookTitle"),
        description: t("settings.taskNotebookDesc"),
        createActionElement: () => notebookSelect,
    });

    setting.addItem({
        title: t("settings.taskParentTitle"),
        description: t("settings.taskParentDesc"),
        direction: "column",
        createActionElement: () => parentSelect,
    });

    setting.addItem({
        title: t("settings.agentWritesTitle"),
        description: t("settings.agentWritesDesc"),
        createActionElement: () => {
            const input = checkbox(s.agentAllowWrites === true, (v) => {
                s.agentAllowWrites = v;
                void persist();
            });
            input.setAttribute("data-quipulo-setting-agent-writes", "1");
            return input;
        },
    });

    setting.addItem({
        title: t("settings.inAppTitle"),
        description: t("settings.inAppDesc"),
        createActionElement: () => checkbox(s.inApp !== false, (v) => { s.inApp = v; void persist(); }),
    });

    setting.addItem({
        title: t("settings.desktopTitle"),
        description: t("settings.desktopDesc"),
        createActionElement: () => checkbox(s.desktop !== false, (v) => {
            s.desktop = v;
            void persist();
            // Permission must be requested inside a **user gesture** — which this is
            if (v) {
                const N = (window as unknown as { Notification?: typeof Notification }).Notification;
                if (N && N.permission === "default") {
                    void N.requestPermission().then((p) => {
                        host.toast(t(p === "granted" ? "settings.permissionGranted" : "settings.permissionDenied"));
                    });
                }
            }
        }),
    });

    setting.addItem({
        title: t("settings.webhookTitle"),
        description: t("settings.webhookDesc"),
        direction: "column",
        createActionElement: () => textInput(s.webhook ?? "", "https://...", (v) => { s.webhook = v; void persist(); }),
    });

    setting.open(t("settings.title"));
}
