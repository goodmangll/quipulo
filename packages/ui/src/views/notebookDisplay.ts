/**
 * Notebook display name: converts the hex emoji code point (e.g. `1f4e5`) returned by SiYuan `lsNotebooks`
 * into an icon character, then appends the name; a missing/unrecognized icon just shows the name.
 */
export function notebookIconChar(icon: string | undefined): string {
    const v = (icon ?? "").trim();
    if (!v) {
        return "";
    }
    if (/^[0-9a-f]{4,6}$/i.test(v)) {
        const cp = Number.parseInt(v, 16);
        if (cp > 0 && cp <= 0x10FFFF) {
            try {
                return String.fromCodePoint(cp);
            } catch {
                return "";
            }
        }
        return "";
    }
    const chars = [...v];
    return chars.length <= 2 ? v : "";
}

export function notebookOptionLabel(n: { name: string; icon?: string }): string {
    const ic = notebookIconChar(n.icon);
    return ic ? `${ic} ${n.name}` : n.name;
}
