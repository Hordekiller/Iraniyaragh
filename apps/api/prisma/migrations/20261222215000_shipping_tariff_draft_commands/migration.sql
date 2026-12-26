-- Immutable optional draft replay evidence; prior sealed revisions remain readable.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "ShippingTariffRevision"
  ADD COLUMN "commandKeyHash" CHAR(64),
  ADD COLUMN "commandFingerprint" CHAR(64),
  ADD CONSTRAINT "ShippingTariffRevision_draft_command_pair" CHECK (
    ("commandKeyHash" IS NULL AND "commandFingerprint" IS NULL)
    OR ("status" = 'DRAFT' AND "approvalReference" IS NULL
      AND "commandKeyHash" IS NOT NULL AND "commandFingerprint" IS NOT NULL
      AND "commandKeyHash" ~ '^[0-9a-f]{64}$' AND "commandFingerprint" ~ '^[0-9a-f]{64}$')
  );
CREATE UNIQUE INDEX "ShippingTariffRevision_actorId_commandKeyHash_key"
  ON "ShippingTariffRevision"("actorId", "commandKeyHash");
COMMIT;
