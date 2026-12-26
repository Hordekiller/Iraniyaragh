ALTER TABLE "InventoryCostPosting" ADD COLUMN "openingStocktakeItemId" TEXT,
ADD COLUMN "openingEvidenceDigest" CHAR(64);
CREATE UNIQUE INDEX "InventoryCostPosting_openingStocktakeItemId_key" ON "InventoryCostPosting" ("openingStocktakeItemId");
ALTER TABLE "InventoryCostPosting" ADD CONSTRAINT "InventoryCostPosting_openingStocktakeItemId_fkey"
FOREIGN KEY ("openingStocktakeItemId") REFERENCES "StocktakeItem" (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Replace only the insert guard; preserve immutability and zero-opening rules.
-- Historical opening references a real completed count and current physical movement cutoff.
CREATE OR REPLACE FUNCTION inventory_cost_posting_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  prior "InventoryCostPosting"%ROWTYPE;
  stock "InventoryBalance"%ROWTYPE;
  counted_at TIMESTAMP(3);
  history_count INTEGER;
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
    IF stock.reserved <> 0 OR stock.available <> NEW.quantity OR NEW."consumedIrr" <> 0 OR NEW.entries <> '[]'::jsonb OR EXISTS (
      SELECT FROM "StockReservation" WHERE "warehouseId"=stock."warehouseId" AND "locationId"=stock."locationId" AND "variantId"=stock."variantId" AND status='ACTIVE'
    ) OR
       NEW."policyVersion" <= COALESCE(prior."policyVersion",0) OR
       NEW."policyVersion" <> (SELECT max(version) FROM "InventoryCostPolicyRevision") THEN
      RAISE EXCEPTION 'Unverified opening';
    END IF;
    IF NEW."openingStocktakeItemId" IS NULL THEN
      IF NEW."openingEvidenceDigest" IS NOT NULL OR NEW.quantity <> 0 OR NEW."acquiredIrr" <> 0 OR
         NEW."movementCount" <> COALESCE(prior."movementCount",0) THEN
        RAISE EXCEPTION 'Unverified zero opening';
      END IF;
    ELSE
      -- A counted opening is a first-time carried asset balance, never historical income/COGS.
      IF prior.id IS NOT NULL OR NEW."acquiredIrr" <> NEW."remainingIrr" OR (NEW.quantity > 0 AND NEW."remainingIrr" <= 0) OR
         NEW."openingEvidenceDigest" IS NULL OR NEW."openingEvidenceDigest" !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid historical opening evidence';
      END IF;
      SELECT item."countedAt" INTO counted_at
      FROM "StocktakeItem" item JOIN "Stocktake" st ON st.id = item."stocktakeId"
      WHERE item.id = NEW."openingStocktakeItemId"
        AND st."warehouseId" = stock."warehouseId" AND item."locationId" = stock."locationId" AND item."variantId" = stock."variantId"
        AND item."countedQty" = stock."onHand" AND item."expectedQty" = item."countedQty" AND item.difference = 0
        AND item."movementId" IS NULL AND item."countedById" IS NOT NULL
        AND st.status = 'COMPLETED' AND st."approvedById" IS NOT NULL AND st."completedAt" >= item."countedAt"
        AND EXISTS (SELECT FROM "AuditLog" a WHERE a.action = 'stocktake.approved' AND a."entityType" = 'Stocktake' AND a."entityId" = st.id AND a."actorId" = st."approvedById")
      FOR SHARE OF item, st;
      IF counted_at IS NULL THEN RAISE EXCEPTION 'Missing matched completed count'; END IF;
      SELECT count(*) INTO history_count FROM "InventoryMovement"
        WHERE "warehouseId" = stock."warehouseId" AND "locationId" = stock."locationId" AND "variantId" = stock."variantId"
          AND type NOT IN ('RESERVATION','RELEASE');
      IF history_count <> NEW."movementCount" OR history_count < 1 OR EXISTS (
        SELECT FROM "InventoryMovement" WHERE "warehouseId"=stock."warehouseId" AND "locationId"=stock."locationId" AND "variantId"=stock."variantId"
          AND type IN ('RESERVATION','RELEASE') AND "createdAt" <= counted_at AND "beforeOnHand" <> "afterOnHand"
      ) OR EXISTS (
        SELECT FROM "InventoryMovement" WHERE "warehouseId" = stock."warehouseId" AND "locationId" = stock."locationId" AND "variantId" = stock."variantId"
          AND type NOT IN ('RESERVATION','RELEASE') AND ("createdAt" > counted_at OR type NOT IN ('RECEIPT','SALE'))
      ) OR EXISTS (
        SELECT FROM (
          SELECT "beforeOnHand", "afterOnHand", quantity, "createdAt",
            lag("afterOnHand", 1, 0) OVER (ORDER BY "createdAt", id) AS prior_quantity,
            lag("createdAt") OVER (ORDER BY "createdAt", id) AS prior_time
          FROM "InventoryMovement"
          WHERE "warehouseId" = stock."warehouseId" AND "locationId" = stock."locationId" AND "variantId" = stock."variantId"
            AND type NOT IN ('RESERVATION','RELEASE')
        ) chain
        WHERE "beforeOnHand" <> prior_quantity OR "afterOnHand"::bigint - "beforeOnHand"::bigint <> quantity
          OR "beforeOnHand" < 0 OR "afterOnHand" < 0 OR prior_time = "createdAt"
      ) OR NOT EXISTS (
        SELECT FROM "InventoryMovement"
        WHERE id = (
          SELECT id FROM "InventoryMovement"
          WHERE "warehouseId" = stock."warehouseId" AND "locationId" = stock."locationId" AND "variantId" = stock."variantId"
            AND type NOT IN ('RESERVATION','RELEASE') ORDER BY "createdAt" DESC, id DESC LIMIT 1
        ) AND "afterOnHand" = NEW.quantity
      ) THEN RAISE EXCEPTION 'Unreconciled historical cutoff'; END IF;
    END IF;
  ELSIF prior.id IS NULL OR prior."policyVersion" <> NEW."policyVersion" OR NEW."openingStocktakeItemId" IS NOT NULL OR NEW."openingEvidenceDigest" IS NOT NULL OR
        NEW."movementCount" <= prior."movementCount" OR
        jsonb_array_length(NEW.entries) <> NEW."movementCount" - prior."movementCount" THEN
    RAISE EXCEPTION 'Invalid posting sequence';
  END IF;
  RETURN NEW;
END;
$$;

-- Linked source count and its approved parent are immutable once relied on.
CREATE FUNCTION inventory_cost_opening_stocktake_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'StocktakeItem' THEN
    IF EXISTS (SELECT FROM "InventoryCostPosting" WHERE "openingStocktakeItemId"=OLD.id) THEN
      RAISE EXCEPTION 'A posted opening relies on this stocktake item';
    END IF;
  ELSIF EXISTS (
    SELECT FROM "InventoryCostPosting" p JOIN "StocktakeItem" i ON i.id=p."openingStocktakeItemId"
    WHERE i."stocktakeId"=OLD.id
  ) THEN
    RAISE EXCEPTION 'A posted opening relies on this stocktake';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inventory_cost_stocktake_item_guard BEFORE UPDATE OR DELETE ON "StocktakeItem"
FOR EACH ROW EXECUTE FUNCTION inventory_cost_opening_stocktake_guard();
CREATE TRIGGER inventory_cost_stocktake_guard BEFORE UPDATE OR DELETE ON "Stocktake"
FOR EACH ROW EXECUTE FUNCTION inventory_cost_opening_stocktake_guard();
