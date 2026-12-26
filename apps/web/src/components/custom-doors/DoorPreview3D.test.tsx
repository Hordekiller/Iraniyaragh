import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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

  it("colors only the perimeter, independently of the selected glass", () => {
    const manufacturing = { ...emptyManufacturing(), profileColor: "BLACK" as const };
    const { container, rerender } = render(<DoorPreview3D {...props} type="DECOFIX" manufacturing={manufacturing} />);
    const face = container.querySelector<HTMLElement>('[data-preview-face="front"]')!;
    const glass = face.querySelector<HTMLElement>("[data-preview-glass]")!;
    const frame = face.querySelector<HTMLElement>("[data-preview-frame]")!;
    const paneColor = glass.style.background;
    const frameColor = frame.style.borderColor;
    expect(face.style.background).toBe("transparent");
    expect(frameColor).not.toBe("");
    rerender(<DoorPreview3D {...props} type="DECOFIX" manufacturing={{ ...manufacturing, profileColor: "GOLD" }} />);
    expect(frame.style.borderColor).not.toBe(frameColor);
    expect(glass.style.background).toBe(paneColor);
    expect(face.style.background).toBe("transparent");
    expect(screen.getByText(/رنگ پروفیل: طلایی/)).toBeInTheDocument();
  });

  it("disables opening for a missing or unrecognized handle and preserves the supported hinge label", () => {
    const manufacturing = { ...emptyManufacturing(), hingeSide: "LEFT" as const };
    const { container, rerender } = render(<DoorPreview3D {...props} type="FORMLEX" manufacturing={manufacturing} />);
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toBeDisabled();
    expect(container.querySelector("[data-preview-handle]")).toBeNull();
    expect(screen.getByRole("img")).toHaveAccessibleName(/گازور چپ/);
    rerender(<DoorPreview3D {...props} type="FORMLEX" manufacturing={{ ...manufacturing, handleSide: "INVALID" as ManufacturingEntry["handleSide"] }} />);
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toBeDisabled();
    expect(container.querySelector("[data-preview-handle]")).toBeNull();
  });

  it("allows adjacent valid sides and mirrors the back fittings in physical coordinates", () => {
    const manufacturing = { ...emptyManufacturing(), hingeSide: "LEFT" as const, handleSide: "TOP" as const };
    const { container } = render(<div dir="rtl"><DoorPreview3D {...props} type="FORMLEX" manufacturing={manufacturing} /></div>);
    expect(container.querySelectorAll('[data-preview-face="back"] [data-preview-fitting="RIGHT"]')).toHaveLength(2);
    expect(container.querySelector('[data-preview-face="front"] [data-preview-handle="TOP"]')).not.toBeNull();
    expect(container.querySelector('[data-preview-face="back"] [data-preview-handle="TOP"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toBeEnabled();
    expect(screen.getByRole("img")).toHaveClass("touch-pan-y");
  });

  it.each([
    [1200, 150, "LEFT", "RIGHT"],
    [150, 2400, "TOP", "BOTTOM"],
  ] as const)("keeps fittings and handle inside the %s × %s mm leaf", (widthMm, heightMm, hingeSide, handleSide) => {
    const manufacturing = { ...emptyManufacturing(), hingeSide, handleSide };
    const { container } = render(<DoorPreview3D {...props} widthMm={widthMm} heightMm={heightMm} type="FORMLEX" manufacturing={manufacturing} />);
    for (const face of container.querySelectorAll<HTMLElement>("[data-preview-face]")) {
      const width = parseFloat(face.style.width);
      const height = parseFloat(face.style.height);
      for (const fitting of face.querySelectorAll<HTMLElement>("[data-preview-handle], [data-preview-fitting]")) {
        const style = fitting.style;
        const horizontalOffset = parseFloat(style.left || style.right || "0");
        const verticalOffset = parseFloat(style.top || style.bottom || "0");
        expect(horizontalOffset + parseFloat(style.width)).toBeLessThanOrEqual(width);
        expect(verticalOffset + parseFloat(style.height)).toBeLessThanOrEqual(height);
      }
    }
  });

  it("provides a keyboard-operable rear viewpoint without requiring an opening or changing sides", () => {
    const manufacturing = { ...emptyManufacturing(), hingeSide: "LEFT" as const, handleSide: "RIGHT" as const };
    const { container } = render(<DoorPreview3D {...props} type="FORMLEX" manufacturing={manufacturing} />);
    const view = container.querySelector<HTMLElement>("[data-preview-view]")!;
    const rearButton = screen.getByRole("button", { name: "نمای پشت" });
    expect(rearButton).toHaveAttribute("type", "button");
    expect(view.style.transform).toContain("rotateY(-28deg)");
    rearButton.focus();
    expect(rearButton).toHaveFocus();
    fireEvent.click(rearButton);
    expect(rearButton).toHaveAttribute("aria-pressed", "true");
    expect(view.style.transform).toContain("rotateY(152deg)");
    expect(screen.getByRole("img")).toHaveAccessibleName(/نمای پشت/);
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toHaveAttribute("aria-pressed", "false");
    expect(manufacturing.hingeSide).toBe("LEFT");
    expect(manufacturing.handleSide).toBe("RIGHT");
    fireEvent.click(rearButton);
    expect(rearButton).toHaveAttribute("aria-pressed", "false");
    expect(view.style.transform).toContain("rotateY(-28deg)");
  });

  it("scales a wide leaf for the measured narrow scene without changing its reported dimensions", () => {
    let notify = () => {};
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) {
        notify = () => callback([], this as unknown as ResizeObserver);
      }
      observe() {}
      disconnect() {}
    });
    try {
      const { container } = render(<DoorPreview3D {...props} widthMm={2000} heightMm={1000} type="FORMLEX" />);
      const scene = screen.getByRole("img");
      Object.defineProperty(scene, "clientWidth", { configurable: true, value: 180 });
      act(() => notify());
      const front = container.querySelector<HTMLElement>('[data-preview-face="front"]')!;
      expect(parseFloat(front.style.width)).toBeCloseTo(120);
      expect(parseFloat(front.style.height)).toBeCloseTo(60);
      expect(scene).toHaveAccessibleName(/عرض 200 و ارتفاع 100/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not animate a conflicting selection", () => {
    const manufacturing: ManufacturingEntry = { ...emptyManufacturing(), hingeSide: "TOP", handleSide: "TOP" };
    render(<DoorPreview3D {...props} type="DECOFIX" manufacturing={manufacturing} />);
    expect(screen.getByRole("button", { name: "باز کردن درب" })).toBeDisabled();
  });
});
