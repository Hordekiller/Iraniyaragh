-- Use only original columns for tables with additive candidate fields.
SELECT 'user|' || to_jsonb(t)::text FROM "User" t WHERE id='crm-rehearsal-user';
SELECT 'customer|' || to_jsonb(t)::text FROM "Customer" t WHERE id='crm-rehearsal-customer';
SELECT 'cart|' || to_jsonb(t)::text FROM "CommerceAlertPreference" t WHERE "userId"='crm-rehearsal-user';
SELECT 'inbox-consent|' || to_jsonb(t)::text FROM "InboxCampaignConsent" t WHERE "userId"='crm-rehearsal-user';
SELECT 'campaign|' || to_jsonb(t)::text FROM (SELECT "id","title","body","startsAt","endsAt","createdAt","version","cancelledAt","completedAt","lastUserId","delivered" FROM "InboxCampaign" WHERE id='crm-rehearsal-campaign') t;
SELECT 'notification|' || to_jsonb(t)::text FROM "InAppNotification" t WHERE id='crm-rehearsal-notification';
SELECT 'templates|' || to_jsonb(t)::text FROM (SELECT "id","version","otpTemplateId","orderPaidTemplateId","shipmentDispatchedTemplateId","shipmentDeliveredTemplateId","updatedAt" FROM "SmsTemplateSettings" WHERE id='customer-sms') t;
SELECT 'event|' || to_jsonb(t)::text FROM "OutboxEvent" t WHERE id='crm-rehearsal-event';
SELECT 'effect|' || to_jsonb(t)::text FROM (SELECT "id","eventId","kind","subjectId","status","attemptCount","lastAttemptAt","nextAttemptAt","lastResultCode","providerMessageId","createdAt","updatedAt" FROM "OutboxEffect" WHERE id='crm-rehearsal-effect') t;
