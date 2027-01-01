import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DoorCatalogPanel } from "./DoorCatalogPanel";
import { apiFetch } from "@/lib/api/client";

vi.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { userId: "synthetic", permissions: ["catalog.read", "catalog.write"] } }),
}));
vi.mock("@/lib/api/client", () => ({ apiFetch: vi.fn() }));
vi.mock("./DoorImagePicker", () => ({ DoorImagePicker: () => null }));
vi.mock("@/components/ui/PageHeader", () => ({ PageHeader: () => null }));

it("shows the legacy minimum, submits both dimensions with the selected version and reloads", async () => {
  const configuration = { technical: null, manualApproval: true, slots: [], incompatible: [],
    components: [], labor: null, additional: [], taxBps: 0, discount: "0", minimumTotal: "0" };
  const model = { id: "test", title: "TEST ONLY", code: "test", type: "FORMLEX", version: 7,
    active: true, imageMediaId: null, configuration };
  const billingMinimum = { widthMm: 650, heightMm: 1200 };
  const read = (item: object) => ({ data: { models: [item], materials: [] } });
  const fetcher = vi.mocked(apiFetch);
  fetcher.mockResolvedValueOnce(read(model)).mockResolvedValueOnce({ data: {} })
    .mockResolvedValueOnce(read({ ...model, version: 8, configuration: { ...configuration, billingMinimum } }));
  render(<DoorCatalogPanel />);
  const select = async () => fireEvent.click(await screen.findByRole("button", { name: /TEST ONLY/ }));
  await select();
  expect(screen.getByText("حداقل ابعاد محاسبه قیمت، نه ابعاد واقعی برش")).toBeVisible();
  const width = () => screen.getByLabelText(/عرض محاسباتی/);
  const height = () => screen.getByLabelText(/ارتفاع محاسباتی/);
  expect(width()).toHaveValue("500");
  expect(height()).toHaveValue("1000");
  const blankColor = screen.getByLabelText("تعرفه رنگ مشکی (ریال)");
  expect(blankColor).toHaveValue("");
  expect(blankColor).not.toBeRequired();
  expect(blankColor.closest("form")?.checkValidity()).toBe(true);
  fireEvent.change(width(), { target: { value: "۶۵۰" } });
  fireEvent.change(height(), { target: { value: "1200" } });
  fireEvent.click(screen.getByRole("button", { name: "ثبت نسخه جدید مدل و قواعد" }));
  expect(await screen.findByText(/نسخه جدید در سرور/)).toBeVisible();
  expect(fetcher).toHaveBeenNthCalledWith(2, "/custom-doors/admin/models", expect.objectContaining({
    method: "PUT", body: expect.objectContaining({ expectedVersion: 7, configuration: { ...configuration, billingMinimum } }),
  }));
  await select();
  expect(width()).toHaveValue("650");
  expect(height()).toHaveValue("1200");
});


it("configures color-specific rates, distinguishes empty from zero and saves model version", async () => {
  const configuration = { technical: null, manualApproval: true, slots: [], incompatible: [], components: [], labor: null, additional: [], taxBps: 0, discount: "0", minimumTotal: "0" };
  const model = { id: "colors", code: "colors", title: "TEST COLOR", type: "FORMLEX", version: 5, active: true, imageMediaId: null, configuration };
  const rates = { BLACK: "0", WHITE: null, GOLD: "250", BRONZE: null };
  const profileColorPricing = { basis: "PER_PROFILE_METER", rates };
  const read = (item: object) => ({ data: { models: [item], materials: [] } });
  const fetcher = vi.mocked(apiFetch);
  fetcher.mockReset().mockResolvedValueOnce(read(model)).mockResolvedValueOnce({ data: {} })
    .mockResolvedValueOnce(read({ ...model, version: 6, configuration: { ...configuration, profileColorPricing } }));
  render(<DoorCatalogPanel />);
  const select = async () => fireEvent.click(await screen.findByRole("button", { name: /TEST COLOR/ }));
  await select();
  const black = () => screen.getByLabelText("تعرفه رنگ مشکی (ریال)");
  const gold = () => screen.getByLabelText("تعرفه رنگ طلایی (ریال)");
  expect(black()).toHaveValue("");
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "مبنای تعرفه رنگ پروفیل" }));
  fireEvent.click(screen.getByRole("option", { name: "به ازای متر طول پروفیل محاسبه‌شده" }));
  fireEvent.change(black(), { target: { value: "۰" } });
  fireEvent.change(gold(), { target: { value: "۲۵۰" } });
  const white = screen.getByLabelText("تعرفه رنگ سفید (ریال)");
  fireEvent.change(white, { target: { value: "100" } });
  fireEvent.change(white, { target: { value: "" } });
  expect(white).not.toBeRequired();
  expect(white.closest("form")?.checkValidity()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "ثبت نسخه جدید مدل و قواعد" }));
  expect(await screen.findByText(/نسخه جدید در سرور/)).toBeVisible();
  expect(fetcher).toHaveBeenNthCalledWith(2, "/custom-doors/admin/models", expect.objectContaining({ method: "PUT", body: expect.objectContaining({ expectedVersion: 5, configuration: { ...configuration, profileColorPricing } }) }));
  await select();
  expect(black()).toHaveValue("0");
  expect(gold()).toHaveValue("250");
});
