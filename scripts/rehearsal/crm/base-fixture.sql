-- Only synthetic rows in the isolated _test database. No provider calls.
BEGIN;
INSERT INTO "User" ("id","mobile","status","isMobileVerified","mobileVerifiedAt","createdAt","updatedAt")
VALUES ('crm-rehearsal-user','+989000000001','ACTIVE',true,'2026-12-01 00:00:00','2026-12-01 00:00:00','2026-12-01 00:00:00');
INSERT INTO "Customer" ("id","userId","mobile","createdAt","updatedAt")
VALUES ('crm-rehearsal-customer','crm-rehearsal-user','+989000000001','2026-12-01 00:00:00','2026-12-01 00:00:00');
INSERT INTO "CommerceAlertPreference" ("userId","cart") VALUES ('crm-rehearsal-user',true);
INSERT INTO "InboxCampaignConsent" ("userId","optedInAt") VALUES ('crm-rehearsal-user','2026-12-01 00:00:00');
INSERT INTO "InboxCampaign" ("id","title","body","startsAt","endsAt","createdAt","version","delivered","completedAt")
VALUES ('crm-rehearsal-campaign','Synthetic legacy inbox','Synthetic legacy content','2026-12-01 00:00:00','2026-12-02 00:00:00','2026-12-01 00:00:00',2,1,'2026-12-02 00:00:00');
INSERT INTO "InAppNotification" ("id","userId","audience","kind","title","body","dedupKey","readAt","createdAt")
VALUES ('crm-rehearsal-notification','crm-rehearsal-user','CUSTOMER','fixture','Synthetic notice','Synthetic content','crm-rehearsal-notice','2026-12-01 00:01:00','2026-12-01 00:00:00');
INSERT INTO "SmsTemplateSettings" ("id","version","otpTemplateId","orderPaidTemplateId","shipmentDispatchedTemplateId","shipmentDeliveredTemplateId","updatedAt")
VALUES ('customer-sms',2,101,102,103,104,'2026-12-01 00:00:00');
INSERT INTO "OutboxEvent" ("id","topic","aggregateType","aggregateId","payload","deduplicationKey","availableAt","publishedAt","consumedAt","createdAt")
VALUES ('crm-rehearsal-event','fixture.accepted','Order','crm-rehearsal-order','{}'::jsonb,'crm-rehearsal-event','2026-12-01 00:00:00','2026-12-01 00:00:00','2026-12-01 00:00:00','2026-12-01 00:00:00');
INSERT INTO "OutboxEffect" ("id","eventId","kind","subjectId","status","attemptCount","lastAttemptAt","nextAttemptAt","lastResultCode","providerMessageId","createdAt","updatedAt")
VALUES ('crm-rehearsal-effect','crm-rehearsal-event','CUSTOMER_ORDER_PAID','crm-rehearsal-order','COMPLETED',1,'2026-12-01 00:00:00','2026-12-01 00:00:00','accepted','123','2026-12-01 00:00:00','2026-12-01 00:00:00');
COMMIT;
