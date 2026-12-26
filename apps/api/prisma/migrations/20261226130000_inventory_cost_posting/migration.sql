CREATE TABLE "InventoryCostPosting" (
  id TEXT PRIMARY KEY, "balanceId" TEXT NOT NULL, sequence INTEGER NOT NULL,
  "policyVersion" INTEGER NOT NULL, method "InventoryCostMethod" NOT NULL,
  opening BOOLEAN NOT NULL, "movementCount" INTEGER NOT NULL, "sourceDigest" CHAR(64) NOT NULL,
  quantity INTEGER NOT NULL, "remainingIrr" BIGINT NOT NULL, "acquiredIrr" BIGINT NOT NULL,
  "consumedIrr" BIGINT NOT NULL, entries JSONB NOT NULL, "actorId" TEXT NOT NULL,
  "commandKey" CHAR(64) NOT NULL, fingerprint CHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "InventoryCostPosting_commandKey_key" ON "InventoryCostPosting" ("commandKey");
CREATE UNIQUE INDEX "InventoryCostPosting_balanceId_sequence_key" ON "InventoryCostPosting" ("balanceId", sequence);

CREATE FUNCTION inventory_cost_posting_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  prior "InventoryCostPosting"%ROWTYPE;
  stock "InventoryBalance"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' OR current_setting('transaction_isolation') <> 'serializable' THEN
    RAISE EXCEPTION 'Cost postings are immutable and require serializable insertion';
  END IF;
  SELECT * INTO STRICT stock FROM "InventoryBalance" WHERE id = NEW."balanceId" FOR UPDATE;
  SELECT * INTO prior FROM "InventoryCostPosting" WHERE "balanceId" = NEW."balanceId" ORDER BY sequence DESC LIMIT 1;
  IF NEW.sequence <> COALESCE(prior.sequence,0)+1 OR NEW.quantity <> stock."onHand" OR
     NEW.quantity < 0 OR NEW."remainingIrr" < 0 OR NEW."acquiredIrr" < 0 OR NEW."consumedIrr" < 0 OR
     (NEW.quantity = 0 AND NEW."remainingIrr" <> 0) OR
     NEW."remainingIrr" <> COALESCE(prior."remainingIrr",0)::numeric + NEW."acquiredIrr" - NEW."consumedIrr" OR
     NOT EXISTS (SELECT FROM "InventoryCostPolicyRevision" WHERE version=NEW."policyVersion" AND method=NEW.method) THEN
    RAISE EXCEPTION 'Unreconciled posting';
  END IF;
  IF NEW.opening THEN
    IF NEW.quantity <> 0 OR stock.reserved <> 0 OR stock.available <> 0 OR
       NEW."acquiredIrr" <> 0 OR NEW."consumedIrr" <> 0 OR NEW.entries <> '[]'::jsonb OR
       NEW."movementCount" <> COALESCE(prior."movementCount",0) OR NEW."policyVersion" <= COALESCE(prior."policyVersion",0) OR
       NEW."policyVersion" <> (SELECT max(version) FROM "InventoryCostPolicyRevision") THEN
      RAISE EXCEPTION 'Unverified opening';
    END IF;
  ELSIF prior.id IS NULL OR prior."policyVersion" <> NEW."policyVersion" OR
        NEW."movementCount" <= prior."movementCount" OR
        jsonb_array_length(NEW.entries) <> NEW."movementCount" - prior."movementCount" THEN
    RAISE EXCEPTION 'Invalid posting sequence';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_cost_posting_guard BEFORE INSERT OR UPDATE OR DELETE ON "InventoryCostPosting"
FOR EACH ROW EXECUTE FUNCTION inventory_cost_posting_guard();
