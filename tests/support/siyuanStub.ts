/** Vitest runtime stub: the `siyuan` npm package has only type declarations and no resolvable JS entry */
export const __settingLog: { items: { title: string; description?: string }[]; opened: string[] } = {
    items: [],
    opened: [],
};

export class Setting {
    addItem(item: { title: string; description?: string }): void {
        __settingLog.items.push(item);
    }

    open(title: string): void {
        __settingLog.opened.push(title);
    }
}
