import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { CatalogProvider } from "../state/CatalogProvider";
import type { CatalogApi, CatalogListResult } from "../services/catalog/types";
import { SearchPage } from "./SearchPage";

function result(): CatalogListResult {
  return {
    items: [
      {
        id: "p-101",
        slug: "ronix-2210-hammer-drill",
        name: "دریل چکشی رونیکس",
        brand: "Ronix",
        category: { id: "cat-power", name: "ابزار برقی", slug: "power-tools" },
        image: "/images/hero1.jpg",
        media: [],
        variants: [],
        description: null,
        price: { amount: "28500000", currency: "IRR" },
        oldPrice: null,
        rating: 4.8,
        reviews: 342,
        stockStatus: "IN_STOCK",
        badge: null,
      },
    ],
    meta: { page: 1, perPage: 24, total: 1, pages: 1 },
  };
}

function stubCatalog(overrides: Partial<CatalogApi> = {}): CatalogApi {
  return {
    listCategories: vi.fn(async () => []),
    getHomepageCollections: vi.fn(async () => ({
      version: 0,
      sections: [],
      updatedAt: null,
    })),
    listProducts: vi.fn(async () => result()),
    suggest: vi.fn(async () => ({ ...result(), facets: { categories: [], brands: [] }, correctedQuery: null })),
    getProductBySlug: vi.fn(async () => {
      throw new Error("not found");
    }),
    ...overrides,
  };
}

function renderSearch(query: string | undefined, api: CatalogApi) {
  return render(
    <MemoryRouter
      initialEntries={[
        query === undefined
          ? "/search"
          : `/search?q=${encodeURIComponent(query)}`,
      ]}
    >
      <Routes>
        <Route
          path="/search"
          element={
            <CatalogProvider api={api}>
              <SearchPage />
            </CatalogProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SearchPage", () => {
  it("asks for a term when the query is empty and never calls the api", () => {
    const api = stubCatalog();
    renderSearch(undefined, api);

    expect(
      screen.getByRole("heading", {
        name: "محصول موردنظرتان را سریع پیدا کنید",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "از دسته‌بندی‌ها شروع کنید" }),
    ).toBeInTheDocument();
    expect(api.listProducts).not.toHaveBeenCalled();
  });

  it("shows the loading state and then the matching products", async () => {
    renderSearch("دریل", stubCatalog());

    expect(await screen.findByText(/برای «دریل»/)).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: /^دریل چکشی رونیکس$/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("۱ کالا یافت شد")).toBeInTheDocument();
  });

  it("shows the total count across pages", async () => {
    renderSearch(
      "bosch",
      stubCatalog({
        listProducts: vi.fn(async () => ({
          items: result().items,
          meta: { page: 1, perPage: 24, total: 3, pages: 1 },
        })),
      }),
    );

    expect(await screen.findByText("۳ کالا یافت شد")).toBeInTheDocument();
  });

  it("shows an empty-result hint when nothing matches", async () => {
    renderSearch(
      "banana",
      stubCatalog({
        listProducts: vi.fn(async () => ({
          items: [],
          meta: { page: 1, perPage: 24, total: 0, pages: 0 },
        })),
      }),
    );

    expect(
      await screen.findByText(/کالایی برای «banana» پیدا نشد/),
    ).toBeInTheDocument();
  });

  it("shows a Persian error alert when the search fails", async () => {
    renderSearch(
      "دریل",
      stubCatalog({
        listProducts: vi.fn(async () => {
          throw new Error("down");
        }),
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "دریافت نتایج جستجو با خطا مواجه شد. لطفاً دوباره تلاش کنید.",
    );
  });

  it("re-runs the search when the query parameter changes", async () => {
    const listProducts = vi.fn(async () => result());
    function Harness() {
      const navigate = useNavigate();
      return (
        <div>
          <CatalogProvider api={stubCatalog({ listProducts })}>
            <SearchPage />
          </CatalogProvider>
          <button onClick={() => navigate("/search?q=two")}>next</button>
        </div>
      );
    }
    render(
      <MemoryRouter initialEntries={["/search?q=one"]}>
        <Routes>
          <Route path="/search" element={<Harness />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole("link", { name: /^دریل چکشی رونیکس$/ });

    fireEvent.click(screen.getByText("next"));

    expect(await screen.findByText(/برای «two»/)).toBeInTheDocument();
    expect(listProducts.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(
      (
        listProducts.mock.calls as unknown as Array<[Record<string, unknown>]>
      )[1][0],
    ).toMatchObject({ search: "two", page: 1, perPage: 24 });
  });

  it("submits a new search from the page form", async () => {
    const listProducts = vi.fn(async () => result());
    renderSearch(undefined, stubCatalog({ listProducts }));
    fireEvent.change(
      screen.getByRole("combobox", { name: "نام یا مدل کالا" }),
      { target: { value: "  دریل  " } },
    );
    fireEvent.click(screen.getByRole("button", { name: "جستجوی کالا" }));
    expect(
      await screen.findByRole("heading", { name: "برای «دریل»" }),
    ).toBeInTheDocument();
    expect(listProducts).toHaveBeenCalledWith(
      expect.objectContaining({ search: "دریل" }),
    );
  });

  it("updates the full result list while typing and keeps active filters", async () => {
    const listProducts = vi.fn(async () => result());
    renderSearch("دریل", stubCatalog({ listProducts }));
    await screen.findByRole("heading", { name: "برای «دریل»" });
    fireEvent.click(screen.getByRole("checkbox", { name: "فقط کالاهای موجود" }));
    await waitFor(() => expect(listProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "دریل", available: true }),
    ));
    const calls = listProducts.mock.calls.length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.change(screen.getByRole("combobox", { name: "نام یا مدل کالا" }), {
        target: { value: "دریل چکشی" },
      });
      // A draft must not trigger a full search before the 180 ms debounce.
      await act(async () => { await vi.advanceTimersByTimeAsync(179); });
      expect(listProducts).toHaveBeenCalledTimes(calls);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByRole("heading", { name: "برای «دریل چکشی»" })).toBeInTheDocument();
      expect(listProducts).toHaveBeenCalledTimes(calls + 1);
      expect(listProducts).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "دریل چکشی", available: true, page: 1 }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies the selected brand and clears it without clearing other filters", async () => {
    const listProducts = vi.fn<CatalogApi["listProducts"]>(async () => result());
    const suggest = vi.fn(async () => ({
      ...result(), correctedQuery: null,
      facets: { categories: [], brands: [{ id: "brand-1", slug: "ronix", name: "رونیکس", count: 1 }] },
    }));
    renderSearch("دریل", stubCatalog({ listProducts, suggest }));
    fireEvent.click(screen.getByRole("checkbox", { name: "فقط کالاهای موجود" }));
    fireEvent.focus(screen.getByRole("combobox", { name: "نام یا مدل کالا" }));
    fireEvent.click(await screen.findByRole("link", { name: "برند رونیکس" }));
    await waitFor(() => expect(listProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "دریل", brand: "ronix", available: true, page: 1 }),
    ));
    fireEvent.click(screen.getByRole("button", { name: "حذف فیلتر برند" }));
    await waitFor(() => {
      const query = listProducts.mock.lastCall?.[0];
      expect(query).toMatchObject({ search: "دریل", available: true, page: 1 });
      expect(query).not.toHaveProperty("brand");
    });
  });

  it("waits for Persian composition before updating the full results", async () => {
    const listProducts = vi.fn(async () => result());
    renderSearch("دریل", stubCatalog({ listProducts }));
    await screen.findByRole("heading", { name: "برای «دریل»" });
    const input = screen.getByRole("combobox", { name: "نام یا مدل کالا" });
    const calls = listProducts.mock.calls.length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.compositionStart(input);
      fireEvent.change(input, { target: { value: "لولا" } });
      await act(async () => { await vi.advanceTimersByTimeAsync(240); });
      expect(screen.getByRole("heading", { name: "برای «دریل»" })).toBeInTheDocument();
      expect(listProducts).toHaveBeenCalledTimes(calls);
      fireEvent.compositionEnd(input, { data: "لولا" });
      await act(async () => { await vi.advanceTimersByTimeAsync(180); });
      expect(screen.getByRole("heading", { name: "برای «لولا»" })).toBeInTheDocument();
      expect(listProducts).toHaveBeenCalledTimes(calls + 1);
      expect(listProducts).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "لولا", page: 1, perPage: 24 }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends server-side filters and pagination with the search term", async () => {
    const listProducts = vi.fn(async () => ({
      ...result(),
      meta: { page: 1, perPage: 24, total: 50, pages: 3 },
    }));
    renderSearch("دریل", stubCatalog({ listProducts }));
    await screen.findByText("۵۰ کالا یافت شد");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "فقط کالاهای موجود" }),
    );
    expect(await screen.findByText("موجود")).toBeInTheDocument();
    expect(listProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "دریل", available: true, page: 1 }),
    );
    fireEvent.click(screen.getByRole("button", { name: /بعدی/ }));
    expect(listProducts).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "دریل", available: true, page: 2 }),
    );
  });

  it("applies category, discount and price sorting on the server", async () => {
    const listProducts = vi.fn(async () => result());
    renderSearch(
      "دریل",
      stubCatalog({
        listCategories: vi.fn(async () => [
          {
            id: "cat-power",
            parentId: null,
            name: "ابزار برقی",
            slug: "power-tools",
            productCount: 3,
            image: "",
          },
        ]),
        listProducts,
      }),
    );
    await screen.findByRole("option", { name: "ابزار برقی" });
    fireEvent.change(screen.getByRole("combobox", { name: "دسته‌بندی" }), {
      target: { value: "cat-power" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "دارای تخفیف" }));
    fireEvent.change(screen.getByRole("combobox", { name: "مرتب‌سازی" }), {
      target: { value: "price_asc" },
    });
    await waitFor(() =>
      expect(listProducts).toHaveBeenLastCalledWith(
        expect.objectContaining({
          search: "دریل",
          categoryId: "cat-power",
          discounted: true,
          sortBy: "price_asc",
        }),
      ),
    );
  });
});
