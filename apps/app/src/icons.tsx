import type { ReactNode } from "react";
import { C } from "@quipulo/ui/mobile/theme";
/**
 * Icon set — hand-drawn line icons (**uniform 1.8 stroke, round caps and joins**).
 *
 * Drawn on `viewBox="0 0 24 24"` with `stroke` only, no fill — so recoloring changes just the `color` prop.
 * No off-the-shelf icon library: this line weight and cap style is part of the visual spec (design language: icon set),
 * and `react-native-svg` paths are light enough.
 *
 * Colors come from the shared `theme` (pure data, zero DOM), so UI tokens don't drift.
 */
import Svg, { Circle, Path, Rect } from "react-native-svg";

export interface IconProps { size?: number; color?: string }

/** Canvas (uniform viewBox, default size 22) */
function canvas(o: IconProps | undefined, children: ReactNode) {
    const size = o?.size ?? 22;
    return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            {children}
        </Svg>
    );
}

const col = (o?: IconProps): string => o?.color ?? C.text;

/** A set of stroked paths (1.8 stroke, round caps/joins — uniform across the set) */
function P({ o, d }: { o?: IconProps; d: string[] }) {
    return (
        <>
            {d.map(one => (
                <Path
                    key={one}
                    d={one}
                    stroke={col(o)}
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                />
            ))}
        </>
    );
}

/** Filled dots */
function Dots({ o, cx, cy, r }: { o?: IconProps; cx: number; cy: number[]; r: number }) {
    return (
        <>
            {cy.map(y => (
                <Circle key={y} cx={cx} cy={y} r={r} fill={col(o)} stroke="none" />
            ))}
        </>
    );
}

export const Icon = {
    /**
     * Settings: **sliders** (not a gear).
     *
     * Settings used to borrow `tag` — wrong semantics. At small size sliders read more clearly than a gear
     * (gear teeth blur together at 22px).
     */
    sliders: (o?: IconProps) => canvas(o, (
        <>
            <Path d="M4 7h16M4 12h16M4 17h16" stroke={col(o)} strokeWidth={1.8} strokeLinecap="round" fill="none" />
            <Circle cx={9} cy={7} r={2.2} stroke={col(o)} strokeWidth={1.8} fill="none" />
            <Circle cx={15} cy={12} r={2.2} stroke={col(o)} strokeWidth={1.8} fill="none" />
            <Circle cx={8} cy={17} r={2.2} stroke={col(o)} strokeWidth={1.8} fill="none" />
        </>
    )),
    /** Today: sun. "Today" and "Next 7 days" both used a calendar icon before, indistinguishable */
    sun: (o?: IconProps) => canvas(o, (
        <>
            <Circle cx={12} cy={12} r={3.8} stroke={col(o)} strokeWidth={1.8} fill="none" />
            <Path
                d="M12 2.6v2.4M12 19v2.4M2.6 12h2.4M19 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7"
                stroke={col(o)} strokeWidth={1.8} strokeLinecap="round" fill="none"
            />
        </>
    )),
    menu: (o?: IconProps) => canvas(o, <P o={o} d={["M4 7h16", "M4 12h16", "M4 17h16"]} />),
    more: (o?: IconProps) => canvas(o, <Dots o={o} cx={12} cy={[6, 12, 18]} r={1.4} />),
    plus: (o?: IconProps) => canvas(o, <P o={o} d={["M12 5.5v13", "M5.5 12h13"]} />),
    back: (o?: IconProps) => canvas(o, <P o={o} d={["M14.5 19l-7-7 7-7"]} />),
    check: (o?: IconProps) => canvas(o, <P o={o} d={["M4.5 12.5l5 5 10-11"]} />),
    chevron: (o?: IconProps) => canvas(o, <P o={o} d={["M9.5 5.5l6.5 6.5-6.5 6.5"]} />),
    chevronDown: (o?: IconProps) => canvas(o, <P o={o} d={["M5.5 9l6.5 6 6.5-6"]} />),
    flag: (o?: IconProps) => canvas(o, <P o={o} d={["M6 21V4.5", "M6 5h10.5l-1.6 3.6L16.5 12H6"]} />),
    send: (o?: IconProps) => canvas(o, <P o={o} d={["M4 12l16-8-6 8 6 8-16-8z"]} />),
    close: (o?: IconProps) => canvas(o, <P o={o} d={["M6 6l12 12", "M18 6L6 18"]} />),
    inbox: (o?: IconProps) => canvas(o, (
        <P o={o} d={[
            "M3.5 13l2.3-7.2A2.2 2.2 0 017.9 4.3h8.2a2.2 2.2 0 012.1 1.5L20.5 13v4.6a2 2 0 01-2 2h-13a2 2 0 01-2-2V13z",
            "M3.5 13h4.2l1 2h6.6l1-2h4.2",
        ]} />
    )),
    bell: (o?: IconProps) => canvas(o, (
        <P o={o} d={[
            "M18.5 16.5H5.5l1.6-2.3V10a4.9 4.9 0 019.8 0v4.2l1.6 2.3z",
            "M10.2 19.5a1.9 1.9 0 003.6 0",
        ]} />
    )),
    repeat: (o?: IconProps) => canvas(o, (
        <P o={o} d={[
            "M4 9.5V7.5A2.5 2.5 0 016.5 5h9.8L13.6 2.6",
            "M20 14.5v2a2.5 2.5 0 01-2.5 2.5H7.7l2.7 2.4",
        ]} />
    )),
    trash: (o?: IconProps) => canvas(o, (
        <P o={o} d={[
            "M4.5 6.5h15",
            "M9 6.5V4.8A1.3 1.3 0 0110.3 3.5h3.4A1.3 1.3 0 0115 4.8v1.7",
            "M6.5 6.5l1 13.2A1.4 1.4 0 008.9 21h6.2a1.4 1.4 0 001.4-1.3l1-13.2",
        ]} />
    )),
    calendar: (o?: IconProps) => canvas(o, (
        <>
            <Rect x={3.5} y={5} width={17} height={15.5} rx={3} stroke={col(o)} strokeWidth={1.8} fill="none" />
            <Path d="M8 3.5v3M16 3.5v3M3.5 10h17" stroke={col(o)} strokeWidth={1.8} strokeLinecap="round" fill="none" />
        </>
    )),
    me: (o?: IconProps) => canvas(o, (
        <>
            <Circle cx={12} cy={8.5} r={3.4} stroke={col(o)} strokeWidth={1.8} fill="none" />
            <Path
                d="M5 20c.6-3.6 3.5-5.6 7-5.6s6.4 2 7 5.6"
                stroke={col(o)} strokeWidth={1.8} strokeLinecap="round" fill="none"
            />
        </>
    )),
    all: (o?: IconProps) => canvas(o, (
        <>
            <Dots o={o} cx={5.5} cy={[7, 12, 17]} r={1.3} />
            <Path d="M10 7h10.5M10 12h10.5M10 17h10.5" stroke={col(o)} strokeWidth={1.8} strokeLinecap="round" fill="none" />
        </>
    )),
    clock: (o?: IconProps) => canvas(o, (
        <>
            <Circle cx={12} cy={12} r={8.5} stroke={col(o)} strokeWidth={1.8} fill="none" />
            <Path d="M12 7.2V12l3.2 2" stroke={col(o)} strokeWidth={1.8} strokeLinecap="round" fill="none" />
        </>
    )),
    tag: (o?: IconProps) => canvas(o, (
        <>
            <Path
                d="M20.6 13.4l-7.3 7.3a2 2 0 01-2.8 0l-7-7A2 2 0 013 12.3V5.2a2.2 2.2 0 012.2-2.2h7.1a2 2 0 011.4.6l6.9 6.9a2 2 0 010 2.9z"
                stroke={col(o)} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none"
            />
            <Circle cx={7.6} cy={7.6} r={1.2} stroke={col(o)} strokeWidth={1.8} fill="none" />
        </>
    )),
    /**
     * List (user-created group).
     *
     * **Cannot use `tag`**: in this symbology `~` is a list and `#` is a tag (SiYuan native tag, used elsewhere in the App);
     * borrowing a tag's label shape collides the two concepts in the UI. Use a "container" metaphor (folder);
     * the notch at top-left distinguishes it from `inbox` (tray).
     */
    folder: (o?: IconProps) => canvas(o, (
        <P o={o} d={["M3.5 7.5A2.5 2.5 0 016 5h3.1c.6 0 1.2.2 1.6.6l1.5 1.6H18a2.5 2.5 0 012.5 2.5v6.8A2.5 2.5 0 0118 19H6a2.5 2.5 0 01-2.5-2.5z"]} />
    )),
};
