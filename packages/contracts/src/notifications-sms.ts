import type { ApiSuccess } from './api';

export type SmsProviderEnvironment = 'development' | 'production' | 'unknown';

export type SmsSendStatus = 'accepted' | 'rejected' | 'rate_limited' | 'unavailable' | 'unknown_result';

export type SmsSecretBackendCapability = 'writable' | 'read_only';

export type SmsAlertThresholds = {
  failureWindowMinutes: number;
  failureCount: number;
};

export type SmsSettingsEditableFields = {
  enabled: boolean;
  templateId: number | null;
  senderLine: string | null;
  timeoutMs: number;
  deliveryStatusEnabled: boolean;
  outageMode: boolean;
  maintenanceMessage: string | null;
  alertThresholds: SmsAlertThresholds | null;
};

export type SmsSettingsFields = SmsSettingsEditableFields & {
  environment: SmsProviderEnvironment;
};

export type SmsSecretStatus = {
  configured: boolean;
  masked: string | null;
  validated: boolean;
  lastRotatedAt: string | null;
};

export type SmsPurposeReadiness = {
  ready: boolean; configured?: boolean; gateEnabled?: boolean; cutoffUtc?: string | null;
  blockingReasons: Array<'PROVIDER_NOT_CONFIGURED' | 'BASE_TEMPLATES_NOT_READY' | 'TEMPLATE_MISSING' | 'TEMPLATE_INVALID' | 'TEMPLATE_DUPLICATE' | 'DISABLED' | 'INVALID_CUTOFF' | 'PROVIDER_CAPABILITY_MISSING' | 'TEST_DESTINATION_MISSING'>;
  warnings: Array<'TEMPLATE_ID_INT32_COMPATIBILITY'>;
};
export type SmsPurposeReadinessKey = 'otp' | 'orderPaid' | 'shipmentDispatched' | 'shipmentDelivered' | 'shipmentTracking' | 'orderCancelled' | 'orderExpired' | 'orderReady' | 'deliveryReport' | 'testSend';
export type SmsSettingsSnapshot = {
  /** Safe configuration readiness only, not verified provider acceptance. */
  purposeReadiness?: Record<SmsPurposeReadinessKey, SmsPurposeReadiness>;
  /** Configured only; provider approval and handset delivery require acceptance. */
  templates?: { otp: boolean; orderPaid: boolean; shipmentDispatched: boolean; shipmentDelivered: boolean };
  version: number;
  updatedAt: string | null;
  settings: SmsSettingsFields;
  secret: SmsSecretStatus;
  secretBackend: SmsSecretBackendCapability;
};

export type SmsSettingsResponse = ApiSuccess<{ snapshot: SmsSettingsSnapshot }>;

export type SmsSettingsUpdatePayload = {
  expectedVersion: number;
  patch: Partial<SmsSettingsEditableFields>;
};

export type SmsSettingsRotateSecretPayload = {
  secret: string;
  confirm: boolean;
  idempotencyKey: string;
};

export type SmsSettingsClearSecretPayload = {
  confirm: boolean;
  idempotencyKey: string;
};

export type SmsSettingsTestSendPayload = {
  confirm: boolean;
  idempotencyKey: string;
};

export type SmsSendOutcome = {
  messageId: string | null;
  status: SmsSendStatus;
};

export type SmsTestSendResponse = ApiSuccess<{ outcome: SmsSendOutcome }>;

export type SmsValidation = {
  checked: boolean;
  providerHealth: SmsProviderHealth;
  lastCheckedAt: string | null;
  errorClass: SmsErrorClass | null;
};

export type SmsValidateResponse = ApiSuccess<{ validation: SmsValidation }>;

export type SmsProviderHealth = 'ok' | 'degraded' | 'down' | 'not_configured' | 'unknown';

export type SmsCircuitState = 'closed' | 'open' | 'half_open' | 'unknown';

export type SmsErrorClass = 'auth' | 'rate_limit' | 'invalid_request' | 'provider_error' | 'timeout' | 'not_configured';

/** Seven-day aggregate over newly monitored, provider-accepted transactional messages. */
export type SmsDeliveryReports = {
  windowHours: number;
  accepted: number;
  handsetDelivered: number;
  carrierAccepted: number;
  pending: number;
  failed: number;
  unknown: number;
};

export type SmsDiagnostics = {
  providerHealth: SmsProviderHealth;
  circuitState: SmsCircuitState;
  lastSuccessfulSendAt: string | null;
  lastErrorClass: SmsErrorClass | null;
  deliveryReports?: SmsDeliveryReports;
};

export type SmsDiagnosticsResponse = ApiSuccess<{ diagnostics: SmsDiagnostics }>;

export type SmsTemplateFields = {
  otpTemplateId: number | null;
  orderPaidTemplateId: number | null;
  shipmentDispatchedTemplateId: number | null;
  shipmentDeliveredTemplateId: number | null;
  /** Optional for older clients. Omission preserves settings; explicit null clears. */
  shipmentTrackingTemplateId?: number | null;
  orderCancelledTemplateId?: number | null;
  orderExpiredTemplateId?: number | null;
  orderReadyTemplateId?: number | null;
};
export type SmsTemplateSettings = SmsTemplateFields & { version: number; updatedAt: string | null };
export type SmsTemplateSettingsResponse = ApiSuccess<{ templates: SmsTemplateSettings }>;
export type SmsTemplateSettingsUpdate = SmsTemplateFields & { expectedVersion: number; idempotencyKey: string };
