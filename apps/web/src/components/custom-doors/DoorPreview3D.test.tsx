import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DoorPreview3D } from "./DoorPreview3D";
import { emptyManufacturing, type ManufacturingEntry } from "./manufacturing-entry";

const props = { widthMm: 900, heightMm: 2100, material: undefined };

describe("visual-only door preview", () => {
  it.each([
    ["LEFT", "RIGHT", "left center", "rotateY(-70deg)", "LEFT"],
    ["RIGHT", "LEFT", "right center", "rotateY(70deg)", "RIGHT"],
    ["TOP", "BOTTOM", "center top", "rotateX(70deg)", "BOTTOM"],
    ["BOTTOM", "TOP", "center bottom", "rotateX(-70deg)", "TOP"],
  ] as const)("uses the %s hinge pivot and %s handle", (hingeSide, handleSide, origin, transform, backHandle) => {
    const manufacturing = { ...emptyManufacturing(), hingeSide, handleSide };
    const { container } = render(<DoorPreview3D {...props} type="FORMLEX" manufacturing={manufacturing} />);
    const leaf = container.querySelector<HTMLElement>("[data-preview-leaf]")!;
    expect(leaf.style.transformOrigin).toBe(origin);
    expect(container.querySelector(`[data-preview-face="front"] [data-preview-handle="${handleSide}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-preview-face="back"] [data-preview-handle="${backHandle}"]`)).not.toBeNull();
    expect(container.querySelectorAll(`[data-preview-face="front"] [data-preview-fitting="${hingeSide}"]`)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "باز کردن درب" }));
    expect(leaf.style.transform).toBe(transform);
    fireEvent.click(screen.getByRole("button", { name: "بستن درب" }));
    expect(leaf.style.transform).toMatch(/\(0deg\)/);
    expect(manufacturing.hingeSide).toBe(hingeSide);
    expect(manufacturing.handleSide).toBe(handleSide);
  });

  it.each([
    ["BLACK", "مشکی"], ["WHITE", "سفید"], ["GOLD", "طلایی"], ["BRONZE", "برنز"],
  ] as const)("labels the %s nominal profile color without inventing a finish", (profileColor, label) => {
    const manufacturing = { ...emptyManufacturing(), profileColor };
    render(<DoorPreview3D {...props} type="DECOFIX" manufacturing={manufacturing} />);
    expect(screen.getByRole("img")).toHaveAccessibleName(new RegExp(`رنگ پروفیل ${label}`));
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toBeDisabled();
  });

  it("uses a complete labelled sample if either dimension is incomplete and does not invent side selections", () => {
    const { container } = render(<DoorPreview3D {...props} widthMm={1000} heightMm={0} type="DECOFIX" manufacturing={emptyManufacturing()} />);
    expect(screen.getByRole("img")).toHaveAccessibleName(/ابعاد نمونه، عرض 90 و ارتفاع 210/);
    expect(screen.getByText(/مساحت هندسی، نه مبنای قیمت/)).toBeInTheDocument();
    expect(container.querySelector("[data-preview-handle]")).toBeNull();
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toBeDisabled();
    expect(screen.getByText("قد انسان نمونه: ۱۷۰ سانتی‌متر")).toBeInTheDocument();
  });

  it("does not animate a conflicting selection", () => {
    const manufacturing: ManufacturingEntry = { ...emptyManufacturing(), hingeSide: "TOP", handleSide: "TOP" };
    render(<DoorPreview3D {...props} type="DECOFIX" manufacturing={manufacturing} />);
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toBeDisabled();
  });
});
