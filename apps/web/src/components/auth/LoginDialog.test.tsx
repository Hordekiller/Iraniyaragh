import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthFixtureClient } from "../../lib/auth/fixtures";
import { MemorySessionStore } from "../../lib/auth/session-store";
import { createAuthenticatedRequest } from "../../lib/auth/authenticated-request";
import { CustomerOtpController } from "../../lib/auth/ui";
import { AuthContext } from "../../state/auth-context";
import { setHelperEnabled, startTour, stopTour } from "../../lib/help-tour-state";
import { LoginDialog } from "./LoginDialog";

afterEach(() => {
  cleanup();
  stopTour();
  setHelperEnabled(null);
});

function dialog(controller: CustomerOtpController, store: MemorySessionStore) {
  return (
    <AuthContext.Provider
      value={{
        identityVersion: store.getIdentityVersion(),
        restored: true,
        state: controller.getState(),
        controller,
        request: createAuthenticatedRequest(store, async () => false),
        open: () => controller.open(),
        close: () => controller.close(),
      }}
    >
      <LoginDialog open onClose={() => undefined} />
    </AuthContext.Provider>
  );
}

describe("LoginDialog delivery evidence", () => {
  it("shows stage-specific instructions inside the login tour only", async () => {
    const store = new MemorySessionStore();
    const api = new AuthFixtureClient({ store });
    vi.spyOn(api, "requestOtp").mockResolvedValue({
      challengeId: "fixture-tour",
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
      deliveryStatus: "unknown_result",
    });
    const controller = new CustomerOtpController(api, store);
    controller.open();
    setHelperEnabled(true);
    startTour("login");
    const view = render(dialog(controller, store));
    await waitFor(() => expect(screen.getByText(/نیازی به ثبت‌نام جداگانه نیست/)).toBeVisible());
    controller.setMobile("09121234567");
    await controller.requestOtp();
    view.rerender(dialog(controller, store));
    await waitFor(() => expect(screen.getByText(/کد ۶ رقمی را فقط اینجا/)).toBeVisible());
    expect(screen.queryByText(/نیازی به ثبت‌نام جداگانه نیست/)).toBeNull();
    await waitFor(() => expect(screen.getByText(/نتیجهٔ ارسال مشخص نیست/)).toBeVisible());
    controller.dispose();
  });

  it("explains ambiguity, preserves code entry and disables immediate resend", async () => {
    const store = new MemorySessionStore();
    const api = new AuthFixtureClient({ store });
    const requestOtp = vi.spyOn(api, "requestOtp").mockResolvedValue({
      challengeId: "unit-challenge",
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
      deliveryStatus: "unknown_result",
    });
    const controller = new CustomerOtpController(api, store);
    controller.open();
    controller.setMobile("09121234567");
    await controller.requestOtp();
    render(dialog(controller, store));
    expect(screen.getByText(/نتیجهٔ ارسال مشخص نیست/)).toBeInTheDocument();
    expect(screen.queryByText(/کد ۶ رقمی را فقط اینجا/)).toBeNull();
    expect(screen.queryByText(/پیامک شد/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("کد تایید")).toBeInTheDocument();
    await controller.resend();
    expect(requestOtp).toHaveBeenCalledOnce();
    controller.dispose();
  });
});
