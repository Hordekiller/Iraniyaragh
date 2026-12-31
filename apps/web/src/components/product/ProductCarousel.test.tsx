import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogProduct } from "../../services/catalog/types";
import { ProductCarousel } from "./ProductCarousel";

const product: CatalogProduct = {
  id: "product-1",
  slug: "hinge",
  name: "لولا آرام‌بند",
  brand: null,
  category: { id: "category-1", name: "یراق کابینت", slug: "cabinet" },
  image: "/images/tool1.jpg",
  media: [],
  variants: [],
  description: null,
  price: { amount: "1000000", currency: "IRR" },
  oldPrice: null,
  rating: null,
  reviews: 0,
  stockStatus: "UNKNOWN",
  badge: null,
};

describe("ProductCarousel", () => {
  const originalScrollBy = HTMLElement.prototype.scrollBy;

  afterEach(() => {
    HTMLElement.prototype.scrollBy = originalScrollBy;
    vi.restoreAllMocks();
  });

  it("exposes a labelled, keyboard-focusable list and scrolls the next set in RTL", () => {
    const scrollBy = vi.fn();
    HTMLElement.prototype.scrollBy = scrollBy;
    render(
      <MemoryRouter>
        <ProductCarousel
          id="popular"
          title="تازه‌ترین کالاها"
          products={[product]}
          moreHref="/search"
        />
      </MemoryRouter>,
    );

    const list = screen.getByRole("list", { name: /فهرست تازه‌ترین کالاها/ });
    expect(list.children).toHaveLength(1);
    expect(list).toHaveAttribute("dir", "rtl");
    expect(list).toHaveAttribute("tabindex", "0");
    Object.defineProperty(list, "clientWidth", {
      configurable: true,
      value: 1000,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "کالاهای بعدی در تازه‌ترین کالاها" }),
    );
    expect(scrollBy).toHaveBeenCalledWith({ left: -800, behavior: "smooth" });
    expect(screen.getByRole("link", { name: /مشاهده همه/ })).toHaveAttribute(
      "href",
      "/search",
    );
  });

  it("appends a separate destination after all real cards when enabled", () => {
    render(<MemoryRouter><ProductCarousel id="home" showEndMoreLink title="یراق" products={[product]} moreHref="/categories/cabinet" /></MemoryRouter>);
    const list = screen.getByRole("list");
    expect(list.children).toHaveLength(2);
    expect(list.firstElementChild).toHaveTextContent(product.name);
    const link = screen.getByRole("link", { name: "مشاهده همهٔ یراق" });
    expect(list.lastElementChild?.firstElementChild).toBe(link);
    expect(link).toHaveAttribute("href", "/categories/cabinet");
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("link", { name: "مشاهده همه" })).toHaveAttribute("href", "/categories/cabinet");
  });

  it.each(["loading", "error", "empty", "no-href"] as const)("omits the end link for %s", state => {
    render(<MemoryRouter><ProductCarousel id="home" showEndMoreLink title="یراق"
      status={state === "loading" || state === "error" ? state : "ready"}
      products={state === "empty" ? [] : [product]} moreHref={state === "no-href" ? undefined : "/search"} /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: "مشاهده همهٔ یراق" })).toBeNull();
    if (state !== "no-href") expect(screen.getByRole("link", { name: "مشاهده همه" })).toHaveAttribute("href", "/search");
  });
});
