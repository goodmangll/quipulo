/**
 * Plugin entry — **assembly only**.
 *
 * No business logic here: write ops live in `plugin/actions.ts`,
 * host adapters in `plugin/hosts.ts`, editor session in `plugin/session.ts`,
 * reminder daemon in `plugin/reminder.ts`.
 *
 * Why split this way: each layer is "functions + explicit dependencies", so it is unit-testable on its own
 * and this class stays assembly-only.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { I18n } from "@quipulo/i18n";
import type { KernelResponse } from "@quipulo/siyuan-client/api/blocks";
import type { TaskLocationTarget, ViewId } from "@quipulo/ui/views/host";
import type { NavDockHandle } from "@quipulo/ui/views/mountNavDock";
import type { TabHandle } from "@quipulo/ui/views/mountTab";
import type { Custom, Tab } from "siyuan";
import type { ProtyleLike } from "./api/dom";
import type { HostDeps } from "./plugin/hosts";
import type { TaskIndex } from "./plugin/taskIndex";
import type { QuipuloSettings } from "./settings";
import type { TaskBar } from "./ui/taskDocBar";
import { ATTR } from "@quipulo/core/model/attrs";
import { toDateStr, toDateTimeStr } from "@quipulo/core/model/date";
import { newTaskAttrs, newTaskFromInput } from "@quipulo/core/model/newTask";
import { callKernel, getTaskAttrs, getTaskTitle, resolveTaskBlock, runSql, setTransport } from "@quipulo/siyuan-client/api/blocks";
import { childTaskProgress, childTasksOf, createSubTask, docInfoOf, listNotebookDocuments, listTaskNotebooks, moveTaskToLocation, openNotebooks, sanitizeTitle, setAttrsAndWait, setTaskTags, taskLocationOf, taskTagsOf } from "@quipulo/siyuan-client/api/views";
import { buildBlockMenuItems } from "@quipulo/ui/panel/blockMenu";
import { patchAbandon } from "@quipulo/ui/panel/panelActions";
import { ensureThemeCss } from "@quipulo/ui/theme/themeCss";
import { createLocalWriteHub } from "@quipulo/ui/views/localWrites";
import { toViewTask } from "@quipulo/ui/views/model";
import { mountNavDock } from "@quipulo/ui/views/mountNavDock";
import { mountTab } from "@quipulo/ui/views/mountTab";
import { listsSql } from "@quipulo/ui/views/query";
import { isTaskDataChange } from "@quipulo/ui/views/txFilter";
import { createViewNav } from "@quipulo/ui/views/viewNav";
import { fetchSyncPost, getActiveEditor, getAllTabs, openTab, Plugin, showMessage } from "siyuan";
import { blockHitFromElement, cursorBlockId } from "./api/dom";
import { loadSettings, saveSettings } from "./api/settings";
import { readSiyuanLang, resolveI18n } from "./i18n";
import * as actions from "./plugin/actions";
import {
    buildBlockMenuDeps, buildNavHost, buildViewHost,
} from "./plugin/hosts";
import { QUIPULO_ICON_RING_PATH, QUIPULO_ICON_TAIL_PATH } from "./plugin/iconMark";
import { createReminderDaemon, notifyDesktop } from "./plugin/reminder";
import { createSession } from "./plugin/session";
import { createTaskIndex } from "./plugin/taskIndex";
import { resolveDefaultTaskLocation, resolveTaskCreationLocation } from "./plugin/taskNotebook";
import { bindTitleIconMenu } from "./plugin/titleMenu";
import { DEFAULT_SETTINGS } from "./settings";
import { injectTaskMenu } from "./ui/blockMenuDom";
import { openSettingsDialog } from "./ui/settingsDialog";
import { createTaskBar } from "./ui/taskDocBar";

const TAB_TYPE = "quipuloTab";
const NAV_DOCK_TYPE = "quipuloNav";

const ICON = `<symbol id="iconQuipulo" viewBox="0 0 256 256">`
    + `<path fill="currentColor" fill-rule="evenodd" d="${QUIPULO_ICON_RING_PATH}"/>`
    + `<path fill="currentColor" d="${QUIPULO_ICON_TAIL_PATH}"/></symbol>`;

export default class Quipulo extends Plugin {
    /** Must come before daemon/session: field init runs in declaration order and it's needed before onload */
    private readonly i18nRuntime: I18n = resolveI18n(this.i18n, readSiyuanLang());
    private tab: TabHandle | null = null;
    private nav: NavDockHandle | null = null;
    /** Current view / counts shared by the left Quipulo nav and task tab */
    private viewNav = createViewNav("today");
    /** Hints from document-side writers so the task tab can apply optimistic overlays immediately */
    private readonly localWrites = createLocalWriteHub();
    /** Info bar inside task documents */
    private taskBar: TaskBar | null = null;

    private settings: QuipuloSettings = { ...DEFAULT_SETTINGS };
    private settingsLoaded = false;

    /**
     * **Synchronous** index of task ids (the block-icon menu must decide synchronously whether a document is a task).
     * See plugin/taskIndex.ts — without it the menu had no task item at all.
     */
    private taskIndex: TaskIndex = createTaskIndex({
        load: async () => {
            const rows = await runSql<{ id: string }>(
                `select b.id from blocks b where b.type='d' and
                 exists (select 1 from attributes a where a.block_id=b.id and a.name='${ATTR.task}' and a.value='1')`,
            );
            return rows.map(r => r.id);
        },
        // i18n-exempt: developer console log, not user-visible UI
        onError: e => console.error(`[Quipulo] task index refresh failed: ${e.message}`),
    });

    private daemon = createReminderDaemon({
        wantsInApp: () => this.settings.inApp !== false,
        wantsDesktop: () => this.settings.desktop !== false,
        toast: m => showMessage(m, 6000),
        notifyDesktop,
        i18n: this.i18nRuntime,
    });

    private session = createSession({
        pluginName: () => this.name,
        openTab: ({ id, icon, title }) => {
            void openTab({ app: this.app, custom: { id, icon, title } });
        },
        findTab: (id) => {
            const t: Tab | undefined = getAllTabs().find(
                x => (x.model as Custom | undefined)?.type === id,
            );
            return t ? { activate: () => t.parent.switchTab(t.headElement) } : null;
        },
        tabType: TAB_TYPE,
        tabTitle: () => this.i18nRuntime.t("tab.title"),
        i18n: this.i18nRuntime,
        tabIcon: "iconQuipulo",
        rawCaret: () => this.rawCaretBlockId(),
        resolveTask: async id => resolveTaskBlock(id),
        toast: (m, ms) => showMessage(m, ms),
    });

    async onload(): Promise<void> {
        // transport: SiYuan's fetchPost returns the data itself, not a {code,msg,data} envelope,
        // so re-wrap it into the shape the api layer expects.
        // ⚠️ Must use fetchSyncPost: without a callback, `fetchPost(url, data)` resolves to undefined.
        const post = fetchSyncPost as unknown as (url: string, data?: unknown) => Promise<KernelResponse>;
        setTransport(async (url, data) => post(url, data ?? {}));

        this.addIcons(ICON);

        // ★ Semantic colors derive from SiYuan theme variables (priority / overdue / charts etc.): inject a CSS variable sheet into <head> once.
        //   (Inline styles can't recolor on theme switch; see theme/themeCss.ts)
        ensureThemeCss();

        const deps: HostDeps = {
            i18n: this.i18nRuntime,
            session: this.session,
            viewNav: this.viewNav,
            localWrites: this.localWrites,
            selectView: view => this.selectView(view),
            todayStr: () => toDateStr(new Date()),
            eventBus: this.eventBus,
            openBlock: id => this.openBlock(id),
            toggleDone: async id => this.toggleDone(id),
            createTask: async input => this.createTask(input),
            defaultLocation: async () => this.defaultLocation(),
            promoteToTask: async id => this.promoteToTask(id),
            forgetTask: id => this.taskIndex.forget(id),
            refreshTaskBar: () => this.taskBar?.refreshAll(),
            toast: (m, ms) => showMessage(m, ms ?? 3000),
            errorToast: m => showMessage(m, 4000, "error"),
        };

        // Task index: the block-icon menu must know **synchronously** whether a document is a task
        await this.taskIndex.refresh();

        // Refresh the task index on "task data actually changed" (same signal as views, see views/txFilter)
        this.eventBus.on("ws-main", (event: CustomEvent) => {
            if (isTaskDataChange(event?.detail)) {
                void this.taskIndex.refresh();
                // Document info bars must update too (otherwise changing the due date and returning shows a stale value)
                this.taskBar?.refreshAll();
            }
        });

        this.setupBlockMenu(deps);
        this.setupNavDock(deps);
        this.setupTab(deps);
        this.setupTaskBar();
        this.setupTitleIconMenu();

        // Reminders: **the front-end copy only runs while the UI is open**, with its own cursor (see plugin/reminder.ts)
        try {
            await this.loadSettingsOnce();
            this.daemon.start();
        } catch (e) {
            showMessage(this.i18nRuntime.t("plugin.startupFailed", { detail: (e as Error).message }), 5000, "error");
        }
    }

    onunload(): void {
        this.daemon.stop();
        this.taskBar?.dispose();
        this.taskBar = null;
        this.nav?.unmount();
        this.nav = null;
        this.tab?.unmount?.();
        this.tab = null;
    }

    /**
     * Settings entry — SiYuan shows a gear in the plugin list that calls this.
     * Uses the native Setting class, looks the same as built-in plugin settings.
     */
    openSetting(): void {
        void openSettingsDialog({
            load: async () => loadSettings(),
            save: async (s) => {
                await saveSettings(s);
                this.settings = s; // Take effect immediately, no restart
                this.settingsLoaded = true;
            },
            notebooks: async () => listTaskNotebooks(),
            documents: async notebookId => listNotebookDocuments(notebookId),
            toast: (m: string) => showMessage(m, 3000),
            i18n: this.i18nRuntime,
        });
    }

    /* ── Assembly details ───────────────────────────────────────────────── */

    /** Block-icon menu → localized task submenu. addItem must be **synchronous**: SiYuan renders the menu immediately after the event returns. */
    private setupBlockMenu(deps: HostDeps): void {
        this.eventBus.on("click-blockicon", (event) => {
            try {
                const { blockElements } = event.detail;
                // Synchronously determine "what was clicked" (click-blockicon must add items before returning)
                const hit = blockHitFromElement(blockElements?.[0] ?? null);
                // Task = document: only docs with custom-quipulo-task count as tasks; otherwise offer "convert to task"
                const inTaskDoc = this.taskIndex.has(hit.docId);
                const id = inTaskDoc ? hit.docId : hit.blockId;
                const items = buildBlockMenuItems(
                    id ? { id, isTask: inTaskDoc } : null,
                    buildBlockMenuDeps(deps),
                );
                if (!items.length) {
                    return;
                }
                // SiYuan 3.8.4 fires click-blockicon **after menu render**, so the official
                // addItem only touches data and not the DOM (same for another independent plugin, see ui/blockMenuDom.ts).
                // So add via the official pattern first, then check on the next tick whether it reached the DOM.
                const menu = event.detail.menu as unknown as {
                    addSeparator?: () => void;
                    addItem?: (o: unknown) => void;
                };
                menu.addSeparator?.();
                for (const it of items) {
                    menu.addItem?.({
                        icon: it.icon,
                        label: it.label,
                        click: () => { void it.click(); },
                    });
                }
                setTimeout(() => {
                    injectTaskMenu(document, items, "iconQuipulo", this.i18nRuntime.t("menu.task"));
                }, 0);
            } catch (e) {
                // Don't swallow silently: failure here looks like "no task item in the menu at all"
                // i18n-exempt: developer console log
                console.error(`[Quipulo] block menu build failed: ${String((e as Error)?.message ?? e)}`);
            }
        });
    }

    /** Document title icon menu: non-task document → in-place "Convert to task" entry */
    private setupTitleIconMenu(): void {
        bindTitleIconMenu(this.eventBus, {
            i18n: this.i18nRuntime,
            isTask: id => this.taskIndex.has(id),
            markAsTask: async (id, protyleEl) => {
                try {
                    await actions.markDocumentAsTask(id);
                    this.taskIndex.remember(id);
                    this.refreshDocumentTaskBars(id, protyleEl);
                    void this.publishGeneratedTask(id);
                    showMessage(this.i18nRuntime.t("toast.markedAsTask"), 3000);
                } catch (e) {
                    showMessage(this.i18nRuntime.t("error.actionPrefix", {
                        detail: (e as Error).message || this.i18nRuntime.t("error.writeFailed"),
                    }), 4000, "error");
                }
            },
            demoteTask: async (id, protyleEl) => {
                this.localWrites.publish({ kind: "remove", id });
                try {
                    await actions.demoteDocumentFromTask(id);
                    this.taskIndex.forget(id);
                    this.refreshDocumentTaskBars(id, protyleEl);
                    showMessage(this.i18nRuntime.t("toast.demotedFromTask"), 3000);
                } catch (e) {
                    this.localWrites.publish({ kind: "cancel", id });
                    showMessage(this.i18nRuntime.t("error.actionPrefix", {
                        detail: (e as Error).message || this.i18nRuntime.t("error.writeFailed"),
                    }), 4000, "error");
                }
            },
        });
    }

    /** Attach the info bar for a just-promoted document to current editors (including other protyles of the same doc in splits) */
    private refreshDocumentTaskBars(id: string, protyleEl: HTMLElement | null): void {
        const els = new Set<HTMLElement>();
        if (protyleEl?.isConnected) {
            els.add(protyleEl);
        }
        document.querySelectorAll<HTMLElement>(".protyle").forEach((el) => {
            if (el.dataset.nodeId === id) {
                els.add(el);
            }
        });
        for (const el of els) {
            this.taskBar?.sync(el, id);
        }
        this.taskBar?.refreshAll();
    }

    /** Left dock nav: shares the left column slot with SiYuan's document tree; no second permanent nav column inside the tab. */
    private setupNavDock(deps: HostDeps): void {
        try {
            this.addDock({
                id: NAV_DOCK_TYPE,
                type: NAV_DOCK_TYPE,
                config: {
                    position: "LeftTop",
                    size: { width: 220, height: 0 },
                    icon: "iconQuipulo",
                    title: this.i18nRuntime.t("brand.name"),
                },
                data: {},
                init: (custom) => {
                    const el = custom?.element as HTMLElement | undefined;
                    if (!el) {
                        return;
                    }
                    this.nav = mountNavDock(el, buildNavHost(deps), this.i18nRuntime);
                },
            });
        } catch (e) {
            showMessage(this.i18nRuntime.t("plugin.navDockFailed", { detail: (e as Error).message }), 6000, "error");
        }
    }

    /** Dock nav view select: update shared view; activate the tab if open, otherwise open it (initial view reads the same state). */
    private selectView(view: ViewId): void {
        this.viewNav.setView(view);
        this.session.openTab();
    }

    /** Full-screen tab: canvas for the views layer. The dock sidebar is too narrow for kanban columns and the 7-column calendar grid. */
    private setupTab(deps: HostDeps): void {
        this.addTab({
            type: TAB_TYPE,
            init: (custom) => {
                const el = custom?.element as HTMLElement | undefined;
                if (!el) {
                    return;
                }
                this.tab = mountTab(el, buildViewHost(deps), this.i18nRuntime);
            },
        });
    }

    /* ── Shared capabilities ────────────────────────────────────────────── */

    private async ensureSettings(): Promise<QuipuloSettings> {
        if (!this.settingsLoaded) {
            this.settings = await loadSettings();
            this.settingsLoaded = true;
        }
        return this.settings;
    }

    private async loadSettingsOnce(): Promise<void> {
        await this.ensureSettings();
    }

    /**
     * Resolve the default destination for new tasks.
     *
     * Uses the saved notebook and optional parent document; without saved values it auto-binds a
     * notebook named with the default task-notebook sentinel. Invalid saved state is reported to
     * the caller for an explicit error message.
     */
    private async resolveDefaultLocation(): Promise<{
        notebookId: string | null;
        parentDocId: string | null;
        error?: "parent-doc-unavailable" | "parent-notebook-mismatch";
    }> {
        const settings = await this.ensureSettings();
        const r = await resolveDefaultTaskLocation(settings, {
            openNotebooks,
            save: async next => this.saveDerivedSettings(next),
            docInfo: docInfoOf,
        });
        return { notebookId: r.notebookId, parentDocId: r.parentDocId, error: r.error };
    }

    /**
     * Persist a derived default-location field without overwriting concurrent changes
     * (for example the Agent write-access toggle edited in another settings dialog).
     */
    private async saveDerivedSettings(next: QuipuloSettings): Promise<void> {
        const live = await loadSettings();
        const merged: QuipuloSettings = {
            ...live,
            taskNotebookId: live.taskNotebookId || next.taskNotebookId || "",
        };
        await saveSettings(merged);
        this.settings = merged;
        this.settingsLoaded = true;
    }

    /** Quiet default destination for creation pickers; null when the saved default is invalid. */
    private async defaultLocation(): Promise<TaskLocationTarget | null> {
        try {
            const r = await this.resolveDefaultLocation();
            if (r.error || !r.notebookId) {
                return null;
            }
            return { notebookId: r.notebookId, parentDocId: r.parentDocId };
        } catch {
            return null;
        }
    }

    private moveErrorMessage(code: string): string {
        const key = code === "task-not-found"
            ? "error.notebook.taskNotFound"
            : code === "task-not-root"
                ? "error.notebook.taskNotRoot"
                : code === "notebook-missing"
                    ? "error.notebook.missing"
                    : code === "parent-doc-missing" || code === "invalid-parent"
                        ? "error.notebook.parentDocMissing"
                        : "error.notebook.moveFailed";
        return this.i18nRuntime.t(key);
    }

    /** Translate shared-layer structured results into user-visible errors in current locale (null when no error) */
    private translateTaskOp(r: { ok?: boolean; code?: string; params?: Record<string, string>; message?: string }): string | null {
        const { t } = this.i18nRuntime;
        if (r.code === "notebook-unavailable") {
            return t("error.task.notebookUnavailable");
        }
        if (r.code === "parent-doc-unavailable") {
            return t("error.task.parentDocUnavailable");
        }
        if (r.code === "parent-doc-move-failed") {
            return t("error.task.parentDocMoveFailed");
        }
        if (r.code === "create-failed") {
            return t("error.task.createFailed");
        }
        if (r.code === "repeat-generate-failed") {
            return t("error.task.repeatGenerateFailed", { detail: r.params?.detail ?? "" });
        }
        if (r.ok === false) {
            return r.message ? t("error.actionPrefix", { detail: r.message }) : t("error.operationFailed");
        }
        return null;
    }

    private async toggleDone(id: string): Promise<void> {
        const r = await actions.toggleTaskDone(id, {
            generateDeps: actions.buildGenerateDeps(
                this.i18nRuntime,
                message => showMessage(message, 4000, "error"),
            ),
        });
        const msg = this.translateTaskOp(r);
        if (msg) {
            showMessage(msg, 4000, "error");
        }
        if (r.ok && r.id) {
            void this.publishGeneratedTask(r.id);
        }
    }

    /** Publish the newly generated recurring task to the task tab immediately (before SQL catches up). */
    private async publishGeneratedTask(id: string): Promise<void> {
        try {
            const [attrs, title, tags] = await Promise.all([
                getTaskAttrs(id),
                getTaskTitle(id),
                taskTagsOf(id).catch(() => []),
            ]);
            const row = toViewTask({
                id,
                title,
                hpath: `/${sanitizeTitle(title)}`,
                pri: attrs[ATTR.pri] ?? null,
                due: attrs[ATTR.due] ?? null,
                start: attrs[ATTR.start] ?? null,
                remind: attrs[ATTR.remind] ?? null,
                repeat: attrs[ATTR.repeat] ?? null,
                lst: attrs[ATTR.list] ?? null,
                done: attrs[ATTR.done] ?? null,
                pin: attrs[ATTR.pin] ?? null,
                tags: tags.join(","),
            }, toDateStr(new Date()));
            this.localWrites.publish({ kind: "add", after: row });
        } catch {
            // Kernel events will still refresh the views; this is only an optimistic shortcut.
        }
    }

    private async createTask(input: NewTask): Promise<string | null> {
        let notebook: string;
        let parentDocId: string | null;
        try {
            const settings = await this.ensureSettings();
            const location = await resolveTaskCreationLocation(settings, input, {
                openNotebooks,
                save: async next => this.saveDerivedSettings(next),
                docInfo: docInfoOf,
            });
            if (location.error) {
                showMessage(this.i18nRuntime.t(location.error === "parent-notebook-mismatch"
                    ? "error.task.parentDocNotebookMismatch"
                    : "error.task.parentDocUnavailable"), 5000, "error");
                return null;
            }
            if (!location.notebookId) {
                showMessage(this.i18nRuntime.t("error.task.notebookUnset"), 5000, "error");
                return null;
            }
            notebook = location.notebookId;
            parentDocId = location.parentDocId;
        } catch (e) {
            showMessage(this.i18nRuntime.t("error.actionPrefix", {
                detail: (e as Error).message || this.i18nRuntime.t("error.task.notebookUnavailable"),
            }), 5000, "error");
            return null;
        }
        const r = await actions.createTaskDoc(input, notebook, parentDocId);
        if (!r.ok) {
            showMessage(this.translateTaskOp(r) ?? this.i18nRuntime.t("plugin.createFailed"), 5000, "error");
            return null;
        }
        return r.id ?? null;
    }

    private async promoteToTask(id: string): Promise<void> {
        let notebook: string | null;
        let parentDocId: string | null;
        try {
            const location = await this.resolveDefaultLocation();
            if (location.error) {
                showMessage(this.i18nRuntime.t(location.error === "parent-notebook-mismatch"
                    ? "error.task.parentDocNotebookMismatch"
                    : "error.task.parentDocUnavailable"), 4000, "error");
                return;
            }
            notebook = location.notebookId;
            parentDocId = location.parentDocId;
        } catch (e) {
            showMessage(this.i18nRuntime.t("error.actionPrefix", {
                detail: (e as Error).message || this.i18nRuntime.t("error.task.notebookUnavailable"),
            }), 4000, "error");
            return;
        }
        if (!notebook) {
            showMessage(this.i18nRuntime.t("error.task.notebookUnset"), 4000, "error");
            return;
        }
        const r = await actions.promoteBlockToTask(id, this.i18nRuntime, notebook, parentDocId);
        if (!r.ok) {
            showMessage(this.translateTaskOp(r) ?? r.message ?? this.i18nRuntime.t("plugin.promoteFailed"), 4000, "error");
            return;
        }
        if (r.toast) {
            showMessage(r.toast, 3000);
        }
        if (r.id) {
            this.taskIndex.remember(r.id); // Just became a task; don't wait for the next refresh
            void this.publishGeneratedTask(r.id);
        }
    }

    private rawCaretBlockId(): string | null {
        try {
            return cursorBlockId(getActiveEditor(true) as unknown as ProtyleLike);
        } catch {
            return null;
        }
    }

    /**
     * Open this task's document — **via SiYuan's own open path**.
     *
     * No splitting, no new groups, no tab management of our own: `openTab` without `position` lands in the
     * current group, and SiYuan **dedups natively** on this path (same document never opens a second writable editor).
     * Splitting is left to the user (SiYuan's native split hotkey/context menu); group ownership stays with them.
     */
    private openBlock(id: string): void {
        void openTab({ app: this.app, doc: { id } });
    }

    /**
     * "Task info bar" + "back to task" entry inside task documents — appears only in `custom-quipulo-task=1` docs.
     *
     * Subscribes to SiYuan's `loaded-protyle-*` (fired on tab switches / reloads / splits):
     * the check must be **synchronous**, so use taskIndex (the in-memory task id set),
     * for the same reason as the block-icon menu (see plugin/taskIndex.ts).
     */
    private setupTaskBar(): void {
        const local = this.localWrites;
        this.taskBar = createTaskBar({
            isTask: id => this.taskIndex.has(id),
            attrs: async id => getTaskAttrs(id),
            titleOf: async id => getTaskTitle(id),
            today: () => toDateStr(new Date()),
            nowStamp: () => toDateTimeStr(new Date()),
            toggleDone: async (id) => {
                local.publish({ kind: "toggleDone", id });
                try {
                    await this.toggleDone(id);
                } catch (e) {
                    local.publish({ kind: "cancel", id });
                    throw e;
                }
            },
            childProgress: async id => childTaskProgress(id),
            writeAttrs: async (id, patch) => {
                local.publish({ kind: "patch", id, attrsPatch: patch });
                try {
                    await setAttrsAndWait(id, patch);
                } catch (e) {
                    local.publish({ kind: "cancel", id });
                    throw e;
                }
            },
            lists: async () => (await runSql<{ name: string }>(listsSql())).map(r => r.name).filter(Boolean),
            tagsOf: async id => taskTagsOf(id),
            setTags: async (id, tags) => {
                local.publish({ kind: "patch", id, tags });
                try {
                    await setTaskTags(id, tags);
                } catch (e) {
                    local.publish({ kind: "cancel", id });
                    throw e;
                }
            },
            renameTask: async (id, title) => {
                local.publish({ kind: "patch", id, title });
                try {
                    await callKernel("/api/filetree/renameDocByID", { id, title });
                } catch (e) {
                    local.publish({ kind: "cancel", id });
                    throw e;
                }
            },
            notebooks: async () => listTaskNotebooks(),
            documents: async notebookId => listNotebookDocuments(notebookId),
            locationOf: async id => taskLocationOf(id),
            childTasks: async id => childTasksOf(id),
            setAbandon: async (id, abandoned) => {
                local.publish({ kind: "patch", id, attrsPatch: patchAbandon(abandoned) });
                try {
                    await setAttrsAndWait(id, patchAbandon(abandoned), ATTR.abandoned, abandoned ? "1" : "");
                } catch (e) {
                    local.publish({ kind: "cancel", id });
                    throw e;
                }
            },
            addSubTask: async (id, title) => {
                const t = newTaskFromInput(title, toDateStr(new Date()));
                const childId = await createSubTask(id, t.title, newTaskAttrs(t));
                if (!childId) {
                    throw new Error(this.i18nRuntime.t("error.task.createFailed"));
                }
            },
            moveToLocation: async (id, target) => {
                const r = await moveTaskToLocation(id, target);
                if (r.ok) {
                    return;
                }
                throw new Error(this.moveErrorMessage(r.code ?? "move-failed"));
            },
            i18n: this.i18nRuntime,
        });
        const onLoaded = (event: CustomEvent): void => {
            try {
                const detail = event.detail as { protyle?: { element?: HTMLElement; block?: { rootID?: string } } } | undefined;
                const protyle = detail?.protyle;
                const el = protyle?.element;
                if (el) {
                    this.taskBar?.sync(el, protyle?.block?.rootID ?? null);
                }
            } catch (e) {
                // i18n-exempt: developer console log
                console.error(`[Quipulo] task doc bar injection failed: ${String((e as Error)?.message ?? e)}`);
            }
        };
        this.eventBus.on("loaded-protyle-dynamic", onLoaded);
        this.eventBus.on("loaded-protyle-static", onLoaded);
        this.eventBus.on("destroy-protyle", (event: CustomEvent) => {
            const el = (event.detail as { protyle?: { element?: HTMLElement } } | undefined)?.protyle?.element;
            if (el) {
                this.taskBar?.remove(el);
            }
        });
    }
}
