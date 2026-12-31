import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogProduct } from "../../services/catalog/types";
import { ProductCarousel } from "./ProductCarousel";
import { CatalogProvider } from "../../state/CatalogProvider";
import { CatalogFixtureClient } from "../../services/catalog/fixtures";
import { CartContext, type CartContextValue } from "../../state/cart-context";
import { ToastContext } from "../feedback/toast-context";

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

  it.each(["default", "offer"] as const)("styles only home %s cards and preserves CTA and sizing", variant => {
    const sellable = { ...product, stockStatus: "IN_STOCK" as const, oldPrice: { amount: "1500000", currency: "IRR" as const } };
    const cart = { state: { phase: 'ready', pendingVariantIds: [] }, add: vi.fn(async () => true) } as unknown as CartContextValue;
    render(<CatalogProvider api={new CatalogFixtureClient({ delayMs: 0 })}><CartContext.Provider value={cart}><ToastContext.Provider value={{ show: vi.fn() }}>
      <MemoryRouter><ProductCarousel id="home-shelf" title="یراق" variant={variant} homeQuickAdd products={[sellable]} />
        <ProductCarousel id="catalog-shelf" title="سایر کالاها" variant={variant} products={[sellable]} /></MemoryRouter>
    </ToastContext.Provider></CartContext.Provider></CatalogProvider>);
    const [home, regular] = screen.getAllByRole("article");
    expect(home).toHaveClass("home-product-card", "bg-[#e8eef5]", "border-brand-silver", "text-slate-950");
    expect(regular).not.toHaveClass("home-product-card");
    expect(regular).toHaveClass("bg-white");
    expect(home?.querySelector("img")?.parentElement?.parentElement).toHaveClass("bg-white", "aspect-square", "lg:aspect-[4/3]");
    expect(home?.querySelector("img")).toHaveAttribute("src", product.image);
    expect(home?.parentElement).toHaveClass("w-[72%]", "sm:w-[42%]", "lg:w-[calc(25%-12px)]");
    expect(within(home!).getByRole("button", { name: `افزودن به سبد خرید: ${product.name}` })).toHaveClass("min-h-11");
    expect(within(home!).getByText(/۳۳٪ تخفیف/)).toBeInTheDocument();
    expect(home.querySelector("span.line-through")).toHaveClass("text-[#475569]");
    expect(regular.querySelector("span.line-through")).toHaveClass("text-slate-500");
    expect(home.querySelector("span.line-through")?.textContent).toEqual(regular.querySelector("span.line-through")?.textContent);
    expect(within(home!).getByRole("button", { name: /افزودن به مقایسه/ })).toBeInTheDocument();
    const details = within(home!).getByRole("link", { name: `دیدن محصول: ${product.name}` });
    expect(details).toHaveAttribute("href", "/products/hinge");
    expect(details).toHaveClass("home-product-card-details", "min-h-11", "bg-white", "text-brand-800", "border-brand-700", "hover:bg-brand-50", "focus-visible:outline-brand-700");
  });

  it("labels both homepage view-all links by shelf while preserving their visible text and destination", () => {
    render(<MemoryRouter><ProductCarousel id="home" homeQuickAdd showEndMoreLink title="یراق" products={[product]} moreHref="/categories/cabinet" />
      <ProductCarousel id="other" homeQuickAdd showEndMoreLink title="نورپردازی" products={[product]} moreHref="/categories/lighting" /></MemoryRouter>);
    for (const [name, href] of [["یراق", "/categories/cabinet"], ["نورپردازی", "/categories/lighting"]]) {
      const links = screen.getAllByRole("link", { name: `مشاهده همهٔ ${name}`, exact: true });
      expect(links).toHaveLength(2);
      for (const link of links) {
        expect(link).toHaveAttribute("href", href);
        expect(link).toHaveTextContent("مشاهده همه");
      }
    }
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
