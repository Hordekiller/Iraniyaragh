DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "NewsletterConsent") OR EXISTS (SELECT 1 FROM "NewsletterDelivery") THEN
    RAISE EXCEPTION 'Legacy in-app consent or history must never become newsletter consent/delivery';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "InboxCampaign" WHERE id='crm-rehearsal-campaign' AND channel='IN_APP' AND segment='ALL'
    AND "maxRecipients" IS NULL AND "budgetIrr" IS NULL) THEN
    RAISE EXCEPTION 'Legacy inbox channel or budget was changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "SmsTemplateSettings" WHERE id='customer-sms'
    AND "shipmentTrackingTemplateId" IS NULL AND "orderCancelledTemplateId" IS NULL
    AND "orderExpiredTemplateId" IS NULL AND "orderReadyTemplateId" IS NULL) THEN
    RAISE EXCEPTION 'New non-approved SMS templates must remain null';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "OutboxEffect" WHERE id='crm-rehearsal-effect'
    AND "smsDeliveryState" IS NULL AND "smsDeliveryCheckedAt" IS NULL AND "smsDeliveryNextCheckAt" IS NULL AND "smsDeliveryCheckCount"=0) THEN
    RAISE EXCEPTION 'Historical accepted SMS must not be backfilled for live DLR polling';
  END IF;
END $$;
