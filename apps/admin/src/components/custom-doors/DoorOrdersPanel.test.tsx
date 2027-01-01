import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DoorOrdersPanel } from "./DoorOrdersPanel";
import { apiFetch } from "@/lib/api/client";

vi.mock("@/lib/auth/AuthProvider", () => ({ useAuth: () => ({ user: { userId: "synthetic", permissions: ["orders.read"] } }) }));
vi.mock("@/lib/api/client", () => ({ apiFetch: vi.fn() }));
vi.mock("@/components/ui/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("./DoorCatalogPanel", () => ({ DoorAdminTabs: () => null }));

it("reads the stored profile color surcharge on a real order detail without altering legacy line snapshots", async () => {
  const line = { item: 0, quantity: 1, widthMm: 500, heightMm: 1000, title: "TEST ONLY", total: "2500", parts: [], model: { type: "FORMLEX", configuration: { labor: null } } };
  const snapshot = { total: "2500", calculatedTotal: "2500", reasons: [], adjustments: [], lines: [line, { ...line, profileColorPrice: { color: "GOLD", basis: "PER_DOOR", rate: "500", amount: "500" } }] };
  const quote = { id: "test-q", version: 1, approved: true, snapshot };
  const order = { id: "test-order", number: "TEST ONLY ORDER", customerId: "test-customer", customerLabel: "TEST ONLY CUSTOMER", status: "AWAITING_DEPOSIT", version: 1, quote, quotes: [quote], items: [], paid: "0", remaining: "2500", requirements: [], payments: [], attachments: [], records: [] };
  vi.mocked(apiFetch).mockResolvedValueOnce({ data: { order } });
  render(<DoorOrdersPanel id="test-order" />);
  const charge = await screen.findByText(/تعرفه اضافه رنگ پروفیل \(هر درب\)/);
  expect(charge).toBeVisible();
  expect(screen.getAllByText(/تعرفه اضافه رنگ پروفیل \(هر درب\)/)).toHaveLength(1);
  expect(charge).toHaveTextContent("۵۰۰ ریال");
});
