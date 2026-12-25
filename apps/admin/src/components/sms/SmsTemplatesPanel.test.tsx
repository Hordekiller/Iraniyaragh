import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SmsTemplateSettings } from "@iranyaragh/contracts";
import {
  SmsNetworkError,
  SmsSessionExpiredError,
  SmsReauthenticationRequiredError,
  SmsVersionConflictError,
} from "@/lib/sms/sms-settings-port";
import { SmsTemplatesPanel } from "./SmsTemplatesPanel";
import { notifyFreshAuthentication } from "@/lib/api/client";
const initial: SmsTemplateSettings = {
  otpTemplateId: null,
  orderPaidTemplateId: null,
  shipmentDispatchedTemplateId: null,
  shipmentDeliveredTemplateId: null,
  version: 0,
  updatedAt: null,
};
const labels = [
  "قالب ورود مشتری",
  "قالب پرداخت سفارش",
  "قالب ارسال مرسوله",
  "قالب تحویل مرسوله",
];
function harness(snapshot = initial) {
  const getTemplates = vi.fn().mockResolvedValue(snapshot);
  const updateTemplates = vi.fn().mockImplementation(async (payload) => ({
    ...payload,
    version: payload.expectedVersion + 1,
    updatedAt: "2026-10-04T12:00:00.000Z",
  }));
  render(<SmsTemplatesPanel service={{ getTemplates, updateTemplates }} />);
  return { getTemplates, updateTemplates };
}
async function edit() {
  await screen.findByLabelText(labels[0]!);
  fireEvent.change(screen.getByLabelText(labels[0]!), {
    target: { value: "۱۲۳" },
  });
}
function save() {
  fireEvent.click(screen.getByRole("button", { name: "ذخیرهٔ قالب‌ها" }));
}

describe("Admin approved template entry", () => {
  it("preserves the template draft through MFA and requires explicit resubmit", async () => {
    const service = harness();
    service.updateTemplates.mockRejectedValueOnce(new SmsReauthenticationRequiredError());
    await edit();
    save();
    await screen.findByText(/تأیید تازهٔ دومرحله‌ای لازم است/);
    expect(screen.queryByRole('link', { name: 'ورود مجدد به پنل' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(labels[0]!)).toHaveValue('۱۲۳');
    act(() => notifyFreshAuthentication());
    expect(service.updateTemplates).toHaveBeenCalledOnce();
    expect(screen.getByLabelText(labels[0]!)).toHaveValue('۱۲۳');
    save();
    await screen.findByRole('status');
    expect(service.updateTemplates).toHaveBeenCalledTimes(2);
  });
  it("loads four non-secret fields and saves Persian numeric IDs through the server contract", async () => {
    const service = harness();
    await edit();
    for (const label of labels)
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    save();
    await screen.findByRole("status");
    expect(service.updateTemplates).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        otpTemplateId: 123,
        orderPaidTemplateId: null,
        expectedVersion: 0,
        idempotencyKey: expect.any(String),
      }),
    );
    expect(screen.getByLabelText(labels[0]!)).toHaveValue("123");
    expect(screen.getByText(/سرویس پیامک را فعال نمی‌کند/)).toBeInTheDocument();
  });
  it("rejects malformed IDs without sending a mutation", async () => {
    const service = harness();
    await edit();
    fireEvent.change(screen.getByLabelText(labels[0]!), {
      target: { value: "1.5" },
    });
    save();
    expect(
      await screen.findByText("شناسهٔ قالب باید عدد صحیح مثبت باشد."),
    ).toBeInTheDocument();
    expect(service.updateTemplates).not.toHaveBeenCalled();
  });
  it("reuses the same idempotent request after an ambiguous network result", async () => {
    const service = harness();
    service.updateTemplates.mockRejectedValueOnce(
      new SmsNetworkError("offline"),
    );
    await edit();
    save();
    await screen.findByText(/نتیجهٔ ذخیره مشخص نیست/);
    const request = service.updateTemplates.mock.calls[0]![0];
    save();
    await screen.findByRole("status");
    expect(service.updateTemplates.mock.calls[1]![0]).toEqual(request);
  });
  it("requires reload after a version conflict and then uses the refreshed version", async () => {
    const service = harness();
    service.updateTemplates.mockRejectedValueOnce(
      new SmsVersionConflictError(),
    );
    await edit();
    save();
    await screen.findByText(/در جای دیگری تغییر/);
    service.getTemplates.mockResolvedValueOnce({
      ...initial,
      version: 4,
      otpTemplateId: 555,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "بارگذاری مجدد قالب‌ها" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText(labels[0]!)).toHaveValue("555"),
    );
    fireEvent.change(screen.getByLabelText(labels[0]!), {
      target: { value: "556" },
    });
    save();
    await screen.findByRole("status");
    expect(service.updateTemplates.mock.calls[1]![0]).toMatchObject({
      expectedVersion: 4,
      otpTemplateId: 556,
    });
  });
  it("offers recovery from a failed read and prevents mutation after session expiry", async () => {
    const getTemplates = vi
      .fn()
      .mockRejectedValueOnce(new SmsNetworkError("offline"))
      .mockResolvedValue(initial);
    const updateTemplates = vi
      .fn()
      .mockRejectedValue(new SmsSessionExpiredError());
    render(<SmsTemplatesPanel service={{ getTemplates, updateTemplates }} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "تلاش مجدد دریافت قالب‌ها" }),
    );
    await edit();
    save();
    expect(
      await screen.findByRole("link", { name: "ورود مجدد به پنل" }),
    ).toHaveAttribute("href", "/login");
    expect(
      screen.getByRole("button", { name: "ذخیرهٔ قالب‌ها" }),
    ).toBeDisabled();
  });
  it("prevents repeated submit while a mutation is in flight", async () => {
    const service = harness();
    service.updateTemplates.mockReturnValueOnce(new Promise(() => {}));
    await edit();
    save();
    const form = screen.getByLabelText(labels[0]!).closest("form")!;
    fireEvent.submit(form);
    expect(service.updateTemplates).toHaveBeenCalledOnce();
  });
});

describe("distinct SMS purpose templates", () => {
  it("rejects reuse of the OTP template for an order notification", async () => {
    const service = harness();
    await edit();
    fireEvent.change(screen.getByLabelText(labels[1]!), {
      target: { value: "123" },
    });
    save();
    expect(
      await screen.findByText(
        "برای هر نوع پیام، شناسهٔ قالب جداگانه وارد کنید.",
      ),
    ).toBeInTheDocument();
    expect(service.updateTemplates).not.toHaveBeenCalled();
  });
});

describe("Tracking code template", () => {
  const trackingLabel = "قالب اعلام کد رهگیری مرسوله";
  it("does not send an unsupported optional field to an older server", async () => {
    const service = harness();
    await edit();
    expect(screen.queryByLabelText(trackingLabel)).not.toBeInTheDocument();
    save();
    await screen.findByRole("status");
    expect(service.updateTemplates.mock.calls[0]![0]).not.toHaveProperty("shipmentTrackingTemplateId");
  });
  it("saves an approved tracking ID and retains the ordinary dispatch template", async () => {
    const snapshot = { ...initial, shipmentDispatchedTemplateId: 42, shipmentTrackingTemplateId: null };
    const service = harness(snapshot);
    const input = await screen.findByLabelText(trackingLabel);
    fireEvent.change(input, { target: { value: "۷۸۹" } });
    save();
    await screen.findByRole("status");
    expect(service.updateTemplates.mock.calls[0]![0]).toMatchObject({
      shipmentTrackingTemplateId: 789, shipmentDispatchedTemplateId: 42,
    });
  });
  it("explicitly clears the tracking template without changing dispatch", async () => {
    const snapshot = { ...initial, shipmentDispatchedTemplateId: 42, shipmentTrackingTemplateId: 789 };
    const service = harness(snapshot);
    fireEvent.change(await screen.findByLabelText(trackingLabel), { target: { value: "" } });
    save();
    await screen.findByRole("status");
    expect(service.updateTemplates.mock.calls[0]![0]).toMatchObject({
      shipmentTrackingTemplateId: null, shipmentDispatchedTemplateId: 42,
    });
  });
  it("rejects reuse of another template ID", async () => {
    const snapshot = { ...initial, otpTemplateId: 789, shipmentTrackingTemplateId: null };
    const service = harness(snapshot);
    fireEvent.change(await screen.findByLabelText(trackingLabel), { target: { value: "789" } });
    save();
    await screen.findByText(/برای هر نوع پیام، شناسهٔ قالب جداگانه وارد کنید/);
    expect(service.updateTemplates).not.toHaveBeenCalled();
  });
});

describe("Additional order state templates", () => {
  it("handles optional state templates without adding unsupported fields", async () => {
    const snapshot = { ...initial, orderCancelledTemplateId: 220, orderExpiredTemplateId: null, orderReadyTemplateId: null };
    const service = harness(snapshot);
    expect(await screen.findByLabelText('قالب لغو سفارش')).toHaveValue('220');
    expect(screen.queryByLabelText('قالب اعلام کد رهگیری مرسوله')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('قالب پایان مهلت پرداخت سفارش'), { target: { value: '۲۲۱' } });
    fireEvent.change(screen.getByLabelText('قالب آماده‌شدن سفارش'), { target: { value: '222' } });
    save();
    await screen.findByRole("status");
    expect(service.updateTemplates.mock.calls[0]![0]).toMatchObject({
      orderCancelledTemplateId: 220, orderExpiredTemplateId: 221, orderReadyTemplateId: 222,
    });
    expect(service.updateTemplates.mock.calls[0]![0]).not.toHaveProperty("shipmentTrackingTemplateId");
  });
  it("requires distinct approved IDs across the new states and existing templates", async () => {
    const snapshot = { ...initial, otpTemplateId: 220, orderCancelledTemplateId: 221, orderReadyTemplateId: null };
    const service = harness(snapshot);
    fireEvent.change(await screen.findByLabelText('قالب آماده‌شدن سفارش'), { target: { value: '220' } });
    save();
    await screen.findByText(/برای هر نوع پیام، شناسهٔ قالب جداگانه وارد کنید/);
    expect(service.updateTemplates).not.toHaveBeenCalled();
  });
});
