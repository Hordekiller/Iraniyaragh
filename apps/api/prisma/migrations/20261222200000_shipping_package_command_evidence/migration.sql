-- Durable idempotency and cost evidence. No business records or permissions
-- are seeded here; canonical RBAC reconciliation owns permission grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE "ShippingPackageCommand" (
  "id" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "keyHash" CHAR(64) NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "revisionId" TEXT NOT NULL,
  "costEvidenceReference" VARCHAR(120),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingPackageCommand_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShippingPackageCommand_hashes" CHECK ("keyHash" ~ '^[0-9a-f]{64}$' AND "payloadHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "ShippingPackageCommand_cost_evidence" CHECK ("costEvidenceReference" IS NULL OR "costEvidenceReference" ~ '[^[:space:]]')
);
CREATE UNIQUE INDEX "ShippingPackageCommand_actorId_keyHash_key" ON "ShippingPackageCommand"("actorId", "keyHash");
CREATE UNIQUE INDEX "ShippingPackageCommand_revisionId_key" ON "ShippingPackageCommand"("revisionId");
ALTER TABLE "ShippingPackageCommand" ADD CONSTRAINT "ShippingPackageCommand_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingPackageCommand" ADD CONSTRAINT "ShippingPackageCommand_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "ShippingPackageRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE FUNCTION shipping_package_command_evidence_valid() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "ShippingPackageRevision" r WHERE r."id" = NEW."revisionId" AND r."actorId" = NEW."actorId"
      AND (r."costRial" IS NULL) = (NEW."costEvidenceReference" IS NULL)) THEN
    RAISE EXCEPTION 'Command evidence must match the package revision actor and cost provenance' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_package_command_evidence_valid_trigger BEFORE INSERT ON "ShippingPackageCommand"
  FOR EACH ROW EXECUTE FUNCTION shipping_package_command_evidence_valid();
CREATE TRIGGER shipping_package_command_immutable_trigger BEFORE UPDATE OR DELETE ON "ShippingPackageCommand"
  FOR EACH ROW EXECUTE FUNCTION shipping_package_revision_immutable();
COMMIT;
