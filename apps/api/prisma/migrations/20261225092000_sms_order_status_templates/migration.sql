-- Add default-inactive status templates and an authoritative ready effect kind.
ALTER TYPE "OutboxEffectKind" ADD VALUE 'CUSTOMER_ORDER_READY_TO_SHIP';
ALTER TABLE "SmsTemplateSettings" ADD COLUMN "orderCancelledTemplateId" BIGINT, ADD COLUMN "orderExpiredTemplateId" BIGINT, ADD COLUMN "orderReadyTemplateId" BIGINT;
ALTER TABLE "SmsTemplateSettings" ADD CONSTRAINT "SmsTemplateSettings_order_cancelled_id_check" CHECK ("orderCancelledTemplateId" IS NULL OR (
  "orderCancelledTemplateId" BETWEEN 1 AND 9999999999 AND
  "orderCancelledTemplateId" IS DISTINCT FROM "otpTemplateId" AND
  "orderCancelledTemplateId" IS DISTINCT FROM "orderPaidTemplateId" AND
  "orderCancelledTemplateId" IS DISTINCT FROM "shipmentDispatchedTemplateId" AND
  "orderCancelledTemplateId" IS DISTINCT FROM "shipmentDeliveredTemplateId" AND
  "orderCancelledTemplateId" IS DISTINCT FROM "shipmentTrackingTemplateId"
));
ALTER TABLE "SmsTemplateSettings" ADD CONSTRAINT "SmsTemplateSettings_order_expired_id_check" CHECK ("orderExpiredTemplateId" IS NULL OR (
  "orderExpiredTemplateId" BETWEEN 1 AND 9999999999 AND
  "orderExpiredTemplateId" IS DISTINCT FROM "otpTemplateId" AND
  "orderExpiredTemplateId" IS DISTINCT FROM "orderPaidTemplateId" AND
  "orderExpiredTemplateId" IS DISTINCT FROM "shipmentDispatchedTemplateId" AND
  "orderExpiredTemplateId" IS DISTINCT FROM "shipmentDeliveredTemplateId" AND
  "orderExpiredTemplateId" IS DISTINCT FROM "shipmentTrackingTemplateId" AND
  "orderExpiredTemplateId" IS DISTINCT FROM "orderCancelledTemplateId"
));
ALTER TABLE "SmsTemplateSettings" ADD CONSTRAINT "SmsTemplateSettings_order_ready_id_check" CHECK ("orderReadyTemplateId" IS NULL OR (
  "orderReadyTemplateId" BETWEEN 1 AND 9999999999 AND
  "orderReadyTemplateId" IS DISTINCT FROM "otpTemplateId" AND
  "orderReadyTemplateId" IS DISTINCT FROM "orderPaidTemplateId" AND
  "orderReadyTemplateId" IS DISTINCT FROM "shipmentDispatchedTemplateId" AND
  "orderReadyTemplateId" IS DISTINCT FROM "shipmentDeliveredTemplateId" AND
  "orderReadyTemplateId" IS DISTINCT FROM "shipmentTrackingTemplateId" AND
  "orderReadyTemplateId" IS DISTINCT FROM "orderCancelledTemplateId" AND
  "orderReadyTemplateId" IS DISTINCT FROM "orderExpiredTemplateId"
));
ALTER TABLE "OutboxEffect" DROP CONSTRAINT "OutboxEffect_sms_template_evidence_check";
ALTER TABLE "OutboxEffect" ADD CONSTRAINT "OutboxEffect_sms_template_evidence_check" CHECK (
  ("smsTemplateId" IS NULL AND "smsTemplatePurpose" IS NULL) OR (
    "smsTemplateId" IS NOT NULL AND "smsTemplateId" BETWEEN 1 AND 9999999999 AND
    "smsTemplatePurpose" IS NOT NULL AND "smsTemplatePurpose" IN
    ('door_quote_approved', 'order_paid', 'shipment_dispatched', 'shipment_delivered', 'shipment_tracking',
     'order_cancelled', 'order_expired', 'order_ready')
  )
);
