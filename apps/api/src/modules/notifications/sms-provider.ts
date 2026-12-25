import type { SmsValidation } from "@iranyaragh/contracts";

export type SmsPurpose =
  | "door_quote_approved"
  | "customer_login"
  | "order_paid"
  | "shipment_dispatched"
  | "shipment_delivered"
  | "shipment_tracking"
  | "order_cancelled"
  | "order_expired"
  | "order_ready";

export const SMS_PROVIDER = Symbol("SMS_PROVIDER");
export const CUSTOMER_OTP_SMS_CONFIG = Symbol("CUSTOMER_OTP_SMS_CONFIG");

export type CustomerOtpSmsConfig = Readonly<{
  templateId: number;
  codeParameterName: string;
  resolveTemplateId?: () => Promise<number | undefined>;
}>;

export type SmsSendRequest = Readonly<{
  purpose: SmsPurpose;
  destination: string;
  templateId: number;
  parameters: Readonly<Record<string, string>>;
  correlationId: string;
}>;

export type SmsRejectionReason =
  | "authentication"
  | "account"
  | "sender"
  | "template"
  | "destination"
  | "content"
  | "credit"
  | "invalid_request"
  | "unknown";

/**
 * `disabled` means the transport is switched off for this deployment and no
 * message left the process. It is distinct from `unavailable`, an authoritative provider response
 * reporting service unavailability. A lost response is `unknown_result`, unlike
 * `rejected`, which is a definite "not delivered". Neither `unavailable` nor
 * `disabled` may ever be reported as `accepted`.
 */
export type SmsSendResult =
  | Readonly<{ status: "accepted"; providerMessageId: string }>
  | Readonly<{ status: "rate_limited" }>
  | Readonly<{ status: "rejected"; reason: SmsRejectionReason }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "unknown_result" }>
  | Readonly<{ status: "disabled" }>;

export type SmsDeliveryState = "telecom_processing" | "carrier_received" | "handset_delivered" |
  "handset_not_delivered" | "telecom_not_reached" | "delivery_error" | "blacklisted";
export type SmsDeliveryReport =
  | Readonly<{ status: "reported"; state: SmsDeliveryState; sendDateTime: number }>
  | Readonly<{ status: "unknown" | "unavailable" | "rate_limited" }>;

export interface SmsProvider {
  /**
   * Providers dispatch at most once. Callers must never automatically retry an
   * unknown_result because the upstream may have accepted the first request.
   */
  send(request: SmsSendRequest): Promise<SmsSendResult>;

  /** A bounded, non-sending account check; not proof of template or handset delivery. */
  checkHealth?(): Promise<SmsValidation>;
  /** Read-only provider receipt for a known accepted ID. Never initiates a send. */
  getDeliveryReport?(providerMessageId: string): Promise<SmsDeliveryReport>;
}


export const SMS_TEMPLATE_RESOLVER = Symbol("SMS_TEMPLATE_RESOLVER");
export interface SmsTemplateResolver {
  resolve(purpose: SmsPurpose): Promise<number | undefined>;
  /** One immutable settings snapshot for related optional purposes. */
  resolveOptionalStatuses?(): Promise<Partial<Record<SmsPurpose, number>>>;
}
