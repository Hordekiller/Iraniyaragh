BEGIN;

-- Keep old application writers compatible and close the gap between backfill
-- and trigger installation. The lock blocks writes while reads remain available.
LOCK TABLE "Product" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "ProductUrlKey" (
    "key" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductUrlKey_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "ProductUrlKey_productId_fkey" FOREIGN KEY ("productId")
        REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE INDEX "ProductUrlKey_productId_idx" ON "ProductUrlKey"("productId");

-- IDs share the public route namespace with current and historical slugs.
INSERT INTO "ProductUrlKey" ("key", "productId")
SELECT "id", "id" FROM "Product"
UNION
SELECT "slug", "id" FROM "Product";

CREATE FUNCTION claim_product_url_key() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    url_key text;
BEGIN
    IF TG_OP = 'UPDATE' AND NEW."slug" = OLD."slug" THEN
        RETURN NEW;
    END IF;

    FOR url_key IN
        SELECT DISTINCT value FROM unnest(
            CASE WHEN TG_OP = 'INSERT' THEN ARRAY[NEW."id", NEW."slug"] ELSE ARRAY[NEW."slug"] END
        ) AS keys(value) ORDER BY value
    LOOP
        INSERT INTO "ProductUrlKey" ("key", "productId") VALUES (url_key, NEW."id")
        ON CONFLICT ("key") DO NOTHING;

        IF NOT FOUND THEN
            PERFORM 1 FROM "ProductUrlKey" WHERE "key" = url_key AND "productId" = NEW."id";
            IF NOT FOUND THEN
                RAISE unique_violation USING MESSAGE = 'Product URL key already belongs to another product',
                    CONSTRAINT = 'ProductUrlKey_pkey';
            END IF;
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "Product_claim_url_key"
AFTER INSERT OR UPDATE OF "slug" ON "Product"
FOR EACH ROW EXECUTE FUNCTION claim_product_url_key();

COMMIT;
