-- Immutable optional command replay evidence; historical records remain compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "ShippingCostEvidenceRevision"
  ADD COLUMN "commandKeyHash" CHAR(64),
  ADD COLUMN "commandFingerprint" CHAR(64),
  ADD CONSTRAINT "ShippingCostEvidenceRevision_command_pair" CHECK (
    ("commandKeyHash" IS NULL AND "commandFingerprint" IS NULL)
    OR ("commandKeyHash" IS NOT NULL AND "commandFingerprint" IS NOT NULL
      AND "commandKeyHash" ~ '^[0-9a-f]{64}$' AND "commandFingerprint" ~ '^[0-9a-f]{64}$')
  );
CREATE UNIQUE INDEX "ShippingCostEvidenceRevision_actorId_commandKeyHash_key"
  ON "ShippingCostEvidenceRevision"("actorId", "commandKeyHash");
COMMIT;
