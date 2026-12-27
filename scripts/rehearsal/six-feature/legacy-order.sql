-- Synthetic, unpaid order and disabled newsletter state on the baseline.
BEGIN;
INSERT INTO "Order" ("id","number","customerId","status","subtotal","discount","shipping","grandTotal",
  "addressSnapshot","shippingMethod","shippingMethodTitle","shippingPolicyRevision","pricePolicyRevision",
  "reservationExpiresAt","createdAt","updatedAt")
VALUES ('six-feature-order','REHEARSAL-SIX','crm-rehearsal-customer','DRAFT',10000,1000,2000,11000,
  '{}'::jsonb,'post','Synthetic carrier','fixture-v1','fixture-v1','2026-12-02','2026-12-01','2026-12-01');
INSERT INTO "Payment" ("id","orderId","provider","status","amount","idempotencyKey",
  "idempotencyFingerprint","gatewayEnvironment","createdAt","updatedAt")
VALUES ('six-feature-payment','six-feature-order','zarinpal','PENDING',11000,'six-feature-payment-key',
  repeat('a',64),'sandbox','2026-12-01','2026-12-01');
INSERT INTO "NewsletterConsent" ("userId","channel","optedInAt","verifiedAt","consentVersion","version","updatedAt")
VALUES ('crm-rehearsal-user','SMS',NULL,'2026-12-01','20261225-v1',2,'2026-12-01');
COMMIT;
