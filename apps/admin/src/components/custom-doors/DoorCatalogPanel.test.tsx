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
