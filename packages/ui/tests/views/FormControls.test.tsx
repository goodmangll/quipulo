// @vitest-environment happy-dom
import { zhI18n } from "@quipulo/i18n";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../src/i18n/context";
import { Combobox, DateField, TimeField } from "../../src/views/FormControls";

afterEach(cleanup);

const OPTIONS = [
    { value: "", label: "Inbox" },
    { value: "Work", label: "Work" },
    { value: "Personal", label: "Personal" },
];

describe("FormControls popovers survive re-renders", () => {
    it("Combobox keeps the same search input and accepts multiple characters", () => {
        const { container } = render(
            <I18nProvider value={zhI18n}>
                <Combobox testId="test-list" value="" options={OPTIONS} onChange={() => {}} ariaLabel="List" placeholder="Search" allowCustom />
            </I18nProvider>,
        );
        fireEvent.click(container.querySelector("[data-quipulo-control='test-list']") as HTMLElement);
        const input = document.querySelector("[data-quipulo-combobox-search='test-list']") as HTMLInputElement;
        expect(input).toBeTruthy();

        fireEvent.change(input, { target: { value: "f" } });
        const afterFirst = document.querySelector("[data-quipulo-combobox-search='test-list']") as HTMLInputElement;
        expect(afterFirst).toBe(input);
        expect(afterFirst.value).toBe("f");

        fireEvent.change(afterFirst, { target: { value: "fi" } });
        expect((document.querySelector("[data-quipulo-combobox-search='test-list']") as HTMLInputElement).value).toBe("fi");
    });

    it("DateField stays open when navigating months", () => {
        const { container } = render(
            <I18nProvider value={zhI18n}>
                <DateField testId="test-date" value="2026-12-29" onChange={() => {}} today="20261229" ariaLabel="Date" placeholder="Pick date" />
            </I18nProvider>,
        );
        fireEvent.click(container.querySelector("[data-quipulo-control='test-date']") as HTMLElement);
        const popover = () => document.querySelector("[data-quipulo-popover='test-date']");
        expect(popover()).toBeTruthy();
        fireEvent.click(popover()!.querySelector("button[aria-label='›']") as HTMLElement);
        expect(popover()).toBeTruthy();
    });
});

describe("FormControls keyboard", () => {
    it("non-searchable Combobox supports ArrowDown / Enter selection", () => {
        const onChange = vi.fn();
        const { container } = render(
            <I18nProvider value={zhI18n}>
                <Combobox testId="kb-list" value="" options={OPTIONS} onChange={onChange} ariaLabel="List" placeholder="Pick" searchable={false} />
            </I18nProvider>,
        );
        const trigger = container.querySelector("[data-quipulo-control='kb-list']") as HTMLElement;
        fireEvent.click(trigger);
        expect(document.querySelector("[data-quipulo-popover='kb-list']")).toBeTruthy();
        fireEvent.keyDown(trigger, { key: "ArrowDown" });
        fireEvent.keyDown(trigger, { key: "Enter" });
        expect(onChange).toHaveBeenCalledWith("Work");
        expect(document.querySelector("[data-quipulo-popover='kb-list']")).toBeNull();
    });
});

describe("TimeField value sync", () => {
    it("updates the selected hour when value changes externally", () => {
        const onChange = vi.fn();
        const { container, rerender } = render(
            <I18nProvider value={zhI18n}>
                <TimeField testId="t" value="14:30" onChange={onChange} ariaLabel="Time" />
            </I18nProvider>,
        );
        fireEvent.click(container.querySelector("[data-quipulo-control='t']") as HTMLElement);
        expect(document.querySelector("[data-quipulo-pick-hour='14']")).toBeTruthy();
        fireEvent.click(document.querySelector("[data-quipulo-pick-minute='45']") as HTMLElement);
        expect(onChange).toHaveBeenLastCalledWith("14:45");

        rerender(
            <I18nProvider value={zhI18n}>
                <TimeField testId="t" value="08:15" onChange={onChange} ariaLabel="Time" />
            </I18nProvider>,
        );
        fireEvent.click(container.querySelector("[data-quipulo-control='t']") as HTMLElement);
        fireEvent.click(document.querySelector("[data-quipulo-pick-minute='30']") as HTMLElement);
        expect(onChange).toHaveBeenLastCalledWith("08:30");
    });
});
