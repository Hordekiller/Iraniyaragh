import type { SmsPurposeReadiness, SmsPurposeReadinessKey, SmsTemplateSettings } from '@iranyaragh/contracts';
import type { ConfigService } from '@nestjs/config';

const templateFields = {
  otp: ['otpTemplateId', 'SMS_IR_OTP_TEMPLATE_ID'],
  orderPaid: ['orderPaidTemplateId', 'SMS_IR_ORDER_PAID_TEMPLATE_ID'],
  shipmentDispatched: ['shipmentDispatchedTemplateId', 'SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID'],
  shipmentDelivered: ['shipmentDeliveredTemplateId', 'SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID'],
  shipmentTracking: ['shipmentTrackingTemplateId', 'SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID'],
  orderCancelled: ['orderCancelledTemplateId', 'SMS_IR_ORDER_CANCELLED_TEMPLATE_ID'],
  orderExpired: ['orderExpiredTemplateId', 'SMS_IR_ORDER_EXPIRED_TEMPLATE_ID'],
  orderReady: ['orderReadyTemplateId', 'SMS_IR_ORDER_READY_TEMPLATE_ID'],
} as const;
type TemplatePurpose = keyof typeof templateFields;
const base = ['otp', 'orderPaid', 'shipmentDispatched', 'shipmentDelivered'] as const;
const purposes = Object.keys(templateFields) as TemplatePurpose[];
const validId = (id: number) => Number.isSafeInteger(id) && id >= 1 && id <= 9_999_999_999;
function gate(config: ConfigService, key: string) {
  const raw = config.get(key);
  return raw === true || raw === 'true';
}
function cutoff(config: ConfigService, key: string, now: number) {
  const raw = config.get(key);
  const valid = typeof raw === 'string' && Number.isFinite(Date.parse(raw)) && new Date(raw).toISOString() === raw;
  return { cutoffUtc: valid ? raw : null, effective: valid && Date.parse(raw) <= now };
}
export function smsPurposeReadiness(config: ConfigService, stored: SmsTemplateSettings | null,
  providerActive: boolean, reportSupported: boolean, testSupported: boolean, now = Date.now()): Record<SmsPurposeReadinessKey, SmsPurposeReadiness> {
  const ids = Object.fromEntries(purposes.map(purpose => {
    const [field, key] = templateFields[purpose];
    const raw = stored ? stored[field] : config.get(key);
    return [purpose, raw == null || raw === '' ? null : Number(raw)];
  })) as Record<TemplatePurpose, number | null>;
  const duplicate = (pool: readonly TemplatePurpose[]) => {
    const configured = pool.map(p => ids[p]).filter(id => id !== null);
    return new Set(configured).size !== configured.length;
  };
  const baseReady = base.every(p => ids[p] !== null && validId(ids[p]!)) && !duplicate(base);
  const make = (configured: boolean, gateEnabled: boolean, cutoffUtc: string | null,
    blockingReasons: SmsPurposeReadiness['blockingReasons'], warnings: SmsPurposeReadiness['warnings'] = []): SmsPurposeReadiness =>
    ({ configured, gateEnabled, cutoffUtc, ready: blockingReasons.length === 0, blockingReasons, warnings });
  const general = (): SmsPurposeReadiness['blockingReasons'] => providerActive ? [] : ['PROVIDER_NOT_CONFIGURED'];
  const template = (purpose: TemplatePurpose) => {
    const reasons = general();
    const id = ids[purpose];
    const optional = !base.some(p => p === purpose);
    if (!baseReady) reasons.push('BASE_TEMPLATES_NOT_READY');
    if (id === null) reasons.push('TEMPLATE_MISSING');
    else if (!validId(id)) reasons.push('TEMPLATE_INVALID');
    if (duplicate(optional ? purposes : base)) reasons.push('TEMPLATE_DUPLICATE');
    const flags = optional ? purpose === 'shipmentTracking' ? ['SMS_IR_SHIPMENT_TRACKING_ENABLED', 'SMS_IR_SHIPMENT_TRACKING_FROM'] :
      ['SMS_IR_ORDER_STATUS_ENABLED', 'SMS_IR_ORDER_STATUS_FROM'] : null;
    const enabled = !flags || gate(config, flags[0]);
    const date = flags ? cutoff(config, flags[1], now) : null;
    if (!enabled) reasons.push('DISABLED');
    if (date && !date.effective) reasons.push('INVALID_CUTOFF');
    return make(id !== null && validId(id), enabled, date?.cutoffUtc ?? null, reasons,
      id !== null && id > 2147483647 ? ['TEMPLATE_ID_INT32_COMPATIBILITY'] : []);
  };
  const result = Object.fromEntries(purposes.map(p => [p, template(p)])) as Record<TemplatePurpose,SmsPurposeReadiness>;
  const deliveryEnabled = gate(config, 'SMS_IR_DELIVERY_REPORT_ENABLED');
  const deliveryDate = cutoff(config, 'SMS_IR_DELIVERY_REPORT_FROM', now);
  const reportReasons = general();
  if (!baseReady) reportReasons.push('BASE_TEMPLATES_NOT_READY');
  if (!deliveryEnabled) reportReasons.push('DISABLED');
  if (!deliveryDate.effective) reportReasons.push('INVALID_CUTOFF');
  if (!reportSupported) reportReasons.push('PROVIDER_CAPABILITY_MISSING');
  const testEnabled = gate(config, 'SMS_IR_TEST_SEND_ENABLED');
  const mobile = config.get('SMS_IR_TEST_MOBILE');
  const destinationConfigured = typeof mobile === 'string' && /^\+989\d{9}$/u.test(mobile);
  const testReasons = [...result.otp.blockingReasons];
  if (!testEnabled) testReasons.push('DISABLED');
  if (!destinationConfigured) testReasons.push('TEST_DESTINATION_MISSING');
  if (!testSupported || config.get('SMS_PROVIDER_MODE') !== 'smsir') testReasons.push('PROVIDER_CAPABILITY_MISSING');
  return { ...result, deliveryReport: make(reportSupported, deliveryEnabled, deliveryDate.cutoffUtc, reportReasons),
    testSend: make(destinationConfigured && result.otp.configured === true, testEnabled, null, testReasons, result.otp.warnings) };
}
