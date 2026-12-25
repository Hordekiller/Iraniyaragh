-- Optional tracking template. No historical effects are replayed or changed.
ALTER TABLE "SmsTemplateSettings" ADD COLUMN "shipmentTrackingTemplateId" BIGINT;
ALTER TABLE "SmsTemplateSettings" ADD CONSTRAINT "SmsTemplateSettings_tracking_id_check" CHECK (
  "shipmentTrackingTemplateId" IS NULL OR (
    "shipmentTrackingTemplateId" BETWEEN 1 AND 9999999999 AND
    "shipmentTrackingTemplateId" IS DISTINCT FROM "otpTemplateId" AND
    "shipmentTrackingTemplateId" IS DISTINCT FROM "orderPaidTemplateId" AND
    "shipmentTrackingTemplateId" IS DISTINCT FROM "shipmentDispatchedTemplateId" AND
    "shipmentTrackingTemplateId" IS DISTINCT FROM "shipmentDeliveredTemplateId"
  )
);
ALTER TABLE "OutboxEffect" ADD COLUMN "smsTemplateId" BIGINT, ADD COLUMN "smsTemplatePurpose" VARCHAR(32);
ALTER TABLE "OutboxEffect" ADD CONSTRAINT "OutboxEffect_sms_template_evidence_check" CHECK (
  ("smsTemplateId" IS NULL AND "smsTemplatePurpose" IS NULL) OR (
    "smsTemplateId" IS NOT NULL AND "smsTemplateId" BETWEEN 1 AND 9999999999 AND
    "smsTemplatePurpose" IS NOT NULL AND "smsTemplatePurpose" IN
    ('door_quote_approved', 'order_paid', 'shipment_dispatched', 'shipment_delivered', 'shipment_tracking')
  )
);
