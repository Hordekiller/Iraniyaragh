ALTER TYPE "OutboxEffectKind" ADD VALUE 'CUSTOMER_SHIPMENT_TRACKING_REGISTERED';
ALTER TABLE "Shipment" ALTER COLUMN "trackingCode" DROP NOT NULL,
  ADD COLUMN "handoffProofReference" VARCHAR(100);
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_tracking_or_handoff_proof"
  CHECK ("trackingCode" IS NOT NULL OR (
    "handoffProofReference" IS NOT NULL AND
    "handoffProofReference" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{3,99}$'
  ));
