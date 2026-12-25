-- Cleanup only the deterministic synthetic records after restore verification,
-- so real integration specs can create independent fixtures.
BEGIN;
DELETE FROM "OutboxEffect" WHERE id='crm-rehearsal-effect' AND "eventId"='crm-rehearsal-event';
DELETE FROM "OutboxEvent" WHERE id='crm-rehearsal-event' AND "deduplicationKey"='crm-rehearsal-event';
DELETE FROM "SmsTemplateSettings" WHERE id='customer-sms' AND "otpTemplateId"=101 AND "version"=2;
DELETE FROM "InboxCampaign" WHERE id='crm-rehearsal-campaign';
DELETE FROM "Customer" WHERE id='crm-rehearsal-customer' AND "userId"='crm-rehearsal-user';
DELETE FROM "User" WHERE id='crm-rehearsal-user';
COMMIT;
