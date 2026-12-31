import type { I18n } from "@quipulo/i18n";
import type { TaskDocOption, TaskLocation, TaskLocationTarget, TaskNotebook } from "@quipulo/ui/views/host";
import type { TaskEditorChange } from "@quipulo/ui/views/TaskEditorDialog";
import type { Root } from "react-dom/client";
import { ATTR } from "@quipulo/core/model/attrs";
import { zhI18n } from "@quipulo/i18n";
import { I18nProvider } from "@quipulo/ui/i18n/context";
import { TaskDocBar } from "@quipulo/ui/views/TaskDocBar";
import { createRoot } from "react-dom/client";
/**
 * Inject the "task info bar" into the editor of a task document.
 *
 * ## Why the check is synchronous
 *
 * Injection happens in `loaded-protyle-*` events, where deciding whether to insert DOM must be **synchronous**;
 * but "is this document a task" requires checking `custom-quipulo-task="1"`.
 * So we use `taskIndex` (the in-memory task id set, see plugin/taskIndex.ts) —
 * same reason it exists for the block-icon menu: synchronous lookup.
 *
 * ## Idempotency
 *
 * SiYuan fires `loaded-protyle-*` repeatedly on tab switches, reloads, and splits, so the same `.protyle`
 * element can be notified multiple times. So we track by **element**: if a bar exists, only update content, never insert twice.
 *
 * ## Single edit dialog
 *
 * The bar only shows a summary + entry point; clicking a field/edit button opens TaskEditorDialog,
 * which writes back all at once on save (attrs/tags/title/notebook) and then refetches to refresh the summary.
 */
export interface TaskBarDeps {
    /** Synchronous check: is this document a task */
    isTask: (id: string | null | undefined) => boolean;
    /** Read task attributes (including custom-quipulo-*) */
    attrs: (id: string) => Promise<Record<string, string>>;
    /** Read document title */
    titleOf?: (id: string) => Promise<string>;
    /** Today `yyyyMMdd` */
    today: () => string;
    /** Current timestamp `yyyyMMddHHmm` for local completion feedback */
    nowStamp?: () => string;
    /** Toggle done / undo done */
    toggleDone: (id: string) => Promise<void>;
    /** Child task progress (the bar's ⤷ 2/5) */
    childProgress: (id: string) => Promise<{ done: number; total: number }>;
    /** Write task attributes (for dialog save) */
    writeAttrs?: (id: string, patch: Record<string, string>) => Promise<void>;
    /** Lazy-load list names (when opening the edit dialog) */
    lists?: () => Promise<string[]>;
    /** Read native document tags */
    tagsOf?: (id: string) => Promise<string[]>;
    /** Write native document tags */
    setTags?: (id: string, tags: string[]) => Promise<void>;
    /** Rename document (title) */
    renameTask?: (id: string, title: string) => Promise<void>;
    /** Open notebooks that can be moved into */
    notebooks?: () => Promise<TaskNotebook[]>;
    /** Documents in a notebook for the parent-document picker */
    documents?: (notebookId: string) => Promise<TaskDocOption[]>;
    /** Current notebook/parent document of the task and whether it can move */
    locationOf?: (id: string) => Promise<TaskLocation | null>;
    /** Move the task to a notebook root or under a document in that notebook */
    moveToLocation?: (id: string, target: TaskLocationTarget) => Promise<void>;
    /** Child task list / create subtask (manageable inside the dialog) */
    childTasks?: (id: string) => Promise<{ id: string; title: string }[]>;
    addSubTask?: (id: string, title: string) => Promise<void>;
    /** Restore an abandoned task */
    setAbandon?: (id: string, abandoned: boolean) => Promise<void>;
    /** Current locale; defaults to Chinese when omitted */
    i18n?: I18n;
}

/**
 * Whether to inject the task bar into this editor — extracted for unit tests.
 * Four "don't inject" cases: not a task, no rootID, already injected for this editor, element not in document.
 */
export function shouldInjectTaskBar(opts: {
    rootId: string | null | undefined;
    isTask: boolean;
    alreadyInjected: boolean;
    connected: boolean;
}): boolean {
    return !!opts.rootId && opts.isTask && !opts.alreadyInjected && opts.connected;
}

interface Entry {
    rootId: string;
    container: HTMLElement;
    root: Root;
    protyleEl: HTMLElement;
    attrs: Record<string, string>;
    title: string;
    tags: string[];
    notebooks: TaskNotebook[];
    location: TaskLocation | null;
    progress?: { done: number; total: number };
}

export interface TaskBar {
    /** Synchronous: align the task bar for this editor */
    sync: (protyleEl: HTMLElement, rootId: string | null | undefined) => void;
    /** Clean up when the document is destroyed */
    remove: (protyleEl: HTMLElement) => void;
    /** Task data changed → refetch for every bar */
    refreshAll: () => void;
    /** Number of mounted bars (diagnostics/tests) */
    count: () => number;
    /** Unmount every bar (plugin unload) */
    dispose: () => void;
}

export function createTaskBar(deps: TaskBarDeps): TaskBar {
    const i18n = deps.i18n ?? zhI18n;
    const entries = new Map<HTMLElement, Entry>();

    const loadEntry = async (entry: Entry): Promise<void> => {
        const [attrs, progress, tags, title, notebooks, location] = await Promise.all([
            deps.attrs(entry.rootId),
            deps.childProgress(entry.rootId).catch(() => undefined),
            deps.tagsOf ? deps.tagsOf(entry.rootId).catch(() => []) : Promise.resolve(entry.tags),
            deps.titleOf ? deps.titleOf(entry.rootId).catch(() => entry.title) : Promise.resolve(entry.title),
            deps.notebooks ? deps.notebooks().catch(() => entry.notebooks) : Promise.resolve(entry.notebooks),
            deps.locationOf ? deps.locationOf(entry.rootId).catch(() => entry.location) : Promise.resolve(entry.location),
        ]);
        if (entries.get(entry.protyleEl) !== entry) {
            return;
        }
        entry.attrs = attrs;
        entry.progress = progress;
        entry.tags = tags;
        entry.title = title;
        entry.notebooks = notebooks;
        entry.location = location;
        renderEntry(entry);
    };

    const saveEntry = async (entry: Entry, change: TaskEditorChange): Promise<void> => {
        if (change.attrsPatch && Object.keys(change.attrsPatch).length > 0 && !deps.writeAttrs) {
            throw new Error(i18n.t("error.writeFailed"));
        }
        if (change.tags && !deps.setTags) {
            throw new Error(i18n.t("error.writeFailed"));
        }
        if (change.title !== undefined && !deps.renameTask) {
            throw new Error(i18n.t("error.writeFailed"));
        }
        if (change.notebookId !== undefined && !deps.moveToLocation) {
            throw new Error(i18n.t("error.writeFailed"));
        }
        const prev = { attrs: entry.attrs, title: entry.title, tags: entry.tags };
        if (change.attrsPatch) {
            const next = { ...entry.attrs };
            for (const [k, v] of Object.entries(change.attrsPatch)) {
                if (v === "") {
                    delete next[k];
                } else {
                    next[k] = v;
                }
            }
            entry.attrs = next;
        }
        if (change.title !== undefined) {
            entry.title = change.title;
        }
        if (change.tags) {
            entry.tags = [...change.tags];
        }
        renderEntry(entry);
        const undo: { name: string; run: () => Promise<unknown> }[] = [];
        try {
            if (change.attrsPatch && Object.keys(change.attrsPatch).length > 0) {
                await deps.writeAttrs!(entry.rootId, change.attrsPatch);
                const inverse: Record<string, string> = {};
                for (const key of Object.keys(change.attrsPatch)) {
                    inverse[key] = prev.attrs[key] ?? "";
                }
                undo.push({ name: "attributes", run: async () => deps.writeAttrs!(entry.rootId, inverse) });
            }
            if (change.tags) {
                await deps.setTags!(entry.rootId, change.tags);
                const oldTags = [...prev.tags];
                undo.push({ name: "tags", run: async () => deps.setTags!(entry.rootId, oldTags) });
            }
            if (change.title !== undefined) {
                await deps.renameTask!(entry.rootId, change.title);
                const oldTitle = prev.title;
                undo.push({ name: "title", run: async () => deps.renameTask!(entry.rootId, oldTitle) });
            }
            if (change.notebookId !== undefined) {
                await deps.moveToLocation!(entry.rootId, {
                    notebookId: change.notebookId,
                    parentDocId: change.parentDocId ?? null,
                });
            }
        } catch (e) {
            const failed: string[] = [];
            for (const step of undo.reverse()) {
                try {
                    await step.run();
                } catch {
                    failed.push(step.name);
                }
            }
            entry.attrs = prev.attrs;
            entry.title = prev.title;
            entry.tags = prev.tags;
            renderEntry(entry);
            if (failed.length > 0) {
                const fields = failed.map(name => i18n.t(`error.field.${name}` as "error.field.attributes")).join(", ");
                throw new Error(i18n.t("error.save.rollbackFailed", {
                    detail: (e as Error)?.message ?? String(e),
                    fields,
                }));
            }
            throw e;
        }
        // Close/confirm immediately; refresh the summary in the background.
        void loadEntry(entry);
    };

    function renderEntry(entry: Entry): void {
        entry.root.render(
            <I18nProvider value={i18n}>
                <TaskDocBar
                    attrs={entry.attrs}
                    title={entry.title}
                    taskId={entry.rootId}
                    today={deps.today()}
                    tags={entry.tags}
                    notebooks={entry.notebooks}
                    location={entry.location}
                    loadDocuments={deps.documents}
                    childProgress={entry.progress}
                    onToggleDone={() => {
                        const prev = entry.attrs;
                        const wasDone = (prev[ATTR.done] ?? "").trim() !== "";
                        entry.attrs = { ...prev, [ATTR.done]: wasDone ? "" : (deps.nowStamp?.() ?? deps.today()) };
                        renderEntry(entry);
                        void deps.toggleDone(entry.rootId).then(() => {
                            void loadEntry(entry);
                        }).catch(() => {
                            entry.attrs = prev;
                            renderEntry(entry);
                        });
                    }}
                    onLoadLists={deps.lists}
                    loadChildTasks={deps.childTasks
                        ? async () => deps.childTasks!(entry.rootId)
                        : undefined}
                    onAddSubTask={deps.addSubTask
                        ? async title => deps.addSubTask!(entry.rootId, title)
                        : undefined}
                    onSave={deps.writeAttrs
                        ? async (change: TaskEditorChange) => saveEntry(entry, change)
                        : undefined}
                    onRestore={deps.setAbandon
                        ? async () => {
                            await deps.setAbandon!(entry.rootId, false);
                            await loadEntry(entry);
                        }
                        : undefined}
                />
            </I18nProvider>,
        );
    }

    const mountBar = (protyleEl: HTMLElement, rootId: string): void => {
        const host = findInsertSpot(protyleEl);
        const container = document.createElement("div");
        container.setAttribute("data-quipulo-docbar-for", rootId);
        // ⚠️ Don't write `after?.nextSibling ?? firstChild`: when the title is the last child,
        //   `nextSibling` is null and `??` treats it as "no title" and falls back to first-child,
        //   putting the bar **above** the title (caught by a unit test).
        if (host.after) {
            host.parent.insertBefore(container, host.after.nextSibling);
        } else {
            host.parent.insertBefore(container, host.parent.firstChild);
        }
        // Mark "this kind of document" so it can be targeted (CSS / future theming relies on it)
        protyleEl.classList.add("quipulo-task-doc");
        const root = createRoot(container);
        const entry: Entry = {
            rootId, container, root, protyleEl,
            attrs: {}, title: "", tags: [], notebooks: [], location: null, progress: undefined,
        };
        entries.set(protyleEl, entry);
        renderEntry(entry);
        void loadEntry(entry).catch(() => undefined);
    };

    return {
        sync(protyleEl, rootId) {
            const entry = entries.get(protyleEl);
            const isTask = deps.isTask(rootId);
            if (!shouldInjectTaskBar({
                rootId,
                isTask,
                alreadyInjected: !!entry,
                connected: protyleEl.isConnected,
            })) {
                // Switching from task document to normal document: remove the bar (same editor element, new document)
                if (entry && (!isTask || entry.rootId !== rootId)) {
                    this.remove(protyleEl);
                }
                return;
            }
            mountBar(protyleEl, rootId as string);
        },

        remove(protyleEl) {
            const entry = entries.get(protyleEl);
            if (!entry) {
                return;
            }
            entries.delete(protyleEl);
            protyleEl.classList.remove("quipulo-task-doc");
            try {
                entry.root.unmount();
            } catch {
                /* Unmount errors shouldn't bubble up */
            }
            entry.container.remove();
        },

        refreshAll() {
            // Clear entries whose element was removed from the document first, to avoid leaks
            [...entries.keys()].forEach((el) => { if (!el.isConnected) { this.remove(el); } });
            [...entries.values()].forEach((entry) => {
                // Demoting a task must remove its doc bar immediately; otherwise it lingers until reload.
                if (!deps.isTask(entry.rootId)) {
                    this.remove(entry.protyleEl);
                    return;
                }
                void loadEntry(entry).catch(() => undefined);
            });
        },

        count: () => entries.size,

        dispose() {
            [...entries.keys()].forEach(el => this.remove(el));
        },
    };
}

/**
 * Insert the bar below the document title (or first in content area if no title).
 *
 * ⚠️ Observed on device: `.protyle-title` is **not** a direct child of `.protyle-content`
 *   (there's a wrapper around the title), so don't use content as parent with `insertBefore(title.nextSibling)` —
 *   it throws `insertBefore: the node before which the new node is to be inserted is not a child of this node`.
 *   The correct parent is **the title's own parent**.
 */
function findInsertSpot(protyleEl: HTMLElement): { parent: HTMLElement; after: Element | null } {
    const title = protyleEl.querySelector(".protyle-title");
    if (title?.parentElement) {
        return { parent: title.parentElement, after: title };
    }
    return { parent: protyleEl.querySelector<HTMLElement>(".protyle-content") ?? protyleEl, after: null };
}
