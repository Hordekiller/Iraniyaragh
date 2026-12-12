BEGIN;

-- Preserve issued documents and revision hashes. New revisions with a source
-- subsidy seal the original tariff and the recorded shipping discount separately.
ALTER TABLE "InvoiceDraft" ADD COLUMN "shippingDiscount" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "InvoiceDraft" ADD CONSTRAINT invoice_draft_shipping_discount_bounds CHECK (
  "shippingDiscount" >= 0 AND "shippingDiscount" <= "shippingAmount" AND
  ("shippingDiscount" = 0 OR ("source" = 'ORDER' AND "doorQuoteId" IS NULL))
);

CREATE OR REPLACE FUNCTION invoice_document_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target text; doc "InvoiceDocument"%ROWTYPE; d "InvoiceDraft"%ROWTYPE; o "Order"%ROWTYPE; p "InvoicePolicyRevision"%ROWTYPE;
 line_count integer; line_gross numeric; line_discount numeric; line_net numeric; line_tax numeric; line_total numeric;
 shipping_net numeric; shipping_tax numeric; source_shipping_discount numeric;
BEGIN
 IF TG_TABLE_NAME = 'InvoiceDraft' THEN
  IF NEW."state" <> 'ISSUED' THEN RETURN NULL; END IF;
  SELECT "id" INTO target FROM "InvoiceDocument" WHERE "draftId" = NEW."id";
  IF target IS NULL THEN RAISE EXCEPTION 'Issued draft requires its final document' USING ERRCODE = '23514'; END IF;
 ELSIF TG_TABLE_NAME = 'InvoiceDocument' THEN target := NEW."id";
 ELSE target := NEW."documentId"; END IF;
 SELECT * INTO doc FROM "InvoiceDocument" WHERE "id" = target;
 SELECT * INTO d FROM "InvoiceDraft" WHERE "id" = doc."draftId";
 SELECT * INTO o FROM "Order" WHERE "id" = doc."orderId";
 SELECT COALESCE(sum("shippingDiscount"), 0) INTO source_shipping_discount
 FROM "PromotionRedemption" WHERE "orderId" = o."id";
 SELECT * INTO p FROM "InvoicePolicyRevision" WHERE "id" = doc."policyRevisionId";
 SELECT count(*),sum("unitPrice"::numeric * "quantity"),sum("discount"),sum("netAmount"),sum("tax"),sum("total")
 INTO line_count,line_gross,line_discount,line_net,line_tax,line_total FROM "InvoiceDocumentLine" WHERE "documentId" = target;
 shipping_net := doc."shipping"; shipping_tax := 0;
 IF p."shippingTaxable" AND p."taxTreatment" <> 'EXEMPT' THEN
  IF p."taxTreatment" = 'INCLUSIVE' THEN shipping_net := round(doc."shipping"::numeric * 10000 / (10000 + p."taxRateBps")); shipping_tax := doc."shipping" - shipping_net;
  ELSE shipping_tax := round(doc."shipping"::numeric * p."taxRateBps" / 10000); END IF;
 END IF;
 IF d."state" <> 'ISSUED' OR d."source" <> 'ORDER' OR d."sourceOrderId" <> o."id" OR d."version" <> doc."draftVersion" OR
 d."sourceOrderVersion" <> doc."orderVersion" OR o."version" <> doc."orderVersion" OR o."status" NOT IN ('PENDING_PAYMENT','PAID','CREDIT_APPROVED') OR
 d."customerId" <> doc."customerId" OR o."customerId" <> doc."customerId" OR d."policyRevisionId" <> p."id" OR NOT p."isActive" OR
 p."version" <> (SELECT max("version") FROM "InvoicePolicyRevision") OR
 doc."subtotal" <> o."subtotal" OR doc."grandTotal" <> o."grandTotal" OR
 d."shippingDiscount" <> source_shipping_discount OR d."shippingAmount" <> o."shipping" OR
 doc."discount" <> o."discount" - source_shipping_discount OR d."globalDiscount" <> doc."discount" OR
 doc."shipping" <> o."shipping" - source_shipping_discount OR
 (doc."snapshot"#>'{shipping,amount}') IS DISTINCT FROM jsonb_build_object('amount',o."shipping"::text,'currency','IRR') OR
 (doc."snapshot"#>'{shipping,discount}') IS DISTINCT FROM
   (CASE WHEN source_shipping_discount > 0 THEN jsonb_build_object('amount',source_shipping_discount::text,'currency','IRR') ELSE NULL END) OR
 line_count NOT BETWEEN 1 AND 50 OR (d."doorQuoteId" IS NULL AND line_count <> (SELECT count(*) FROM "OrderItem" WHERE "orderId" = o."id")) OR (d."doorQuoteId" IS NOT NULL AND line_count <> 1) OR
 line_count <> (SELECT count(*) FROM "InvoiceDraftLine" WHERE "draftId" = d."id") OR
 line_gross <> doc."subtotal" OR line_discount <> doc."discount" OR line_net + shipping_net <> doc."netAmount" OR line_tax + shipping_tax <> doc."tax" OR line_total + shipping_net + shipping_tax <> doc."grandTotal" OR
 doc."period" <> extract(year from (doc."issuedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::integer OR
 doc."number" <> 'IRY-' || doc."period"::text || '-' || lpad(doc."sequence"::text, greatest(6,length(doc."sequence"::text)), '0') OR
 NOT EXISTS (SELECT 1 FROM "InvoiceDocumentEvent" WHERE "documentId" = target AND "action" = 'ISSUED' AND "actorId" = doc."issuedById") OR
 NOT EXISTS (SELECT 1 FROM "InvoiceIssueCommand" WHERE "documentId" = target AND "draftId" = d."id" AND "committedVersion" = d."version" AND "actorId" = doc."issuedById") OR
 EXISTS (SELECT 1 FROM "InvoiceDocumentLine" l JOIN "OrderItem" i ON i."id" = l."orderItemId"
 LEFT JOIN "InvoiceDraftLine" dl ON dl."draftId" = d."id" AND dl."ordinal" = l."ordinal"
 WHERE l."documentId" = target AND (i."orderId" <> o."id" OR l."variantId" <> i."variantId" OR l."quantity" <> i."quantity" OR l."unitPrice" <> i."unitPrice" OR l."sku" <> i."sku" OR l."title" <> i."title" OR
 dl."id" IS NULL OR dl."variantId" <> l."variantId" OR dl."quantity" <> l."quantity" OR dl."unitPrice" <> l."unitPrice" OR dl."discount" <> 0 OR
 l."netAmount"::numeric <> CASE WHEN p."taxTreatment" = 'INCLUSIVE' THEN round((l."unitPrice"::numeric * l."quantity" - l."discount") * 10000 / (10000 + p."taxRateBps")) ELSE l."unitPrice"::numeric * l."quantity" - l."discount" END OR
 l."tax"::numeric <> CASE WHEN p."taxTreatment" = 'EXEMPT' THEN 0 WHEN p."taxTreatment" = 'INCLUSIVE' THEN l."unitPrice"::numeric * l."quantity" - l."discount" - l."netAmount" ELSE round(l."netAmount"::numeric * p."taxRateBps" / 10000) END)) OR
 (d."doorQuoteId" IS NOT NULL AND (
 NOT EXISTS (SELECT 1 FROM "DoorQuotation" q JOIN "DoorOrder" dd ON dd.id=q."orderId" WHERE q.id=d."doorQuoteId" AND q.approved AND q.total=doc."grandTotal" AND q.version=dd."currentQuoteVersion" AND dd.status<>'CANCELLED') OR
 EXISTS(SELECT 1 FROM "InvoiceDocumentLine" l LEFT JOIN "InvoiceDraftLine" dl ON dl."draftId"=d.id AND dl.ordinal=l.ordinal WHERE l."documentId"=target AND
 (l."orderItemId" IS NOT NULL OR l."variantId" IS NOT NULL OR l.quantity<>1 OR l."unitPrice"<>doc."grandTotal" OR l.discount<>0 OR dl.id IS NULL OR dl."variantId" IS NOT NULL OR dl.quantity<>1 OR dl."unitPrice"<>l."unitPrice" OR dl.discount<>0 OR l.sku<>dl.sku OR l.title<>dl.title OR
 l."netAmount"::numeric <> CASE WHEN p."taxTreatment"='INCLUSIVE' THEN round(l."unitPrice"::numeric*10000/(10000+p."taxRateBps")) ELSE l."unitPrice" END OR
 l.tax::numeric <> CASE WHEN p."taxTreatment"='EXEMPT' THEN 0 WHEN p."taxTreatment"='INCLUSIVE' THEN l."unitPrice"-l."netAmount" ELSE round(l."netAmount"::numeric*p."taxRateBps"/10000) END)))) OR
 doc."snapshot"->>'id' IS DISTINCT FROM doc."id" OR doc."snapshot"->>'number' IS DISTINCT FROM doc."number" OR
 doc."snapshot"->>'orderId' IS DISTINCT FROM o."id" OR doc."snapshot"->>'customerId' IS DISTINCT FROM doc."customerId" OR
 doc."snapshot"->>'buyerLabel' IS DISTINCT FROM d."buyerLabel" OR doc."snapshot"->'address' IS DISTINCT FROM d."addressSnapshot" OR doc."snapshot"->>'note' IS DISTINCT FROM d."note" OR
 doc."snapshot"->'seller' IS DISTINCT FROM jsonb_build_object('name',p."sellerName",'address',p."sellerAddress",'contact',p."sellerContact") OR
 doc."snapshot"->'taxPolicy' IS DISTINCT FROM jsonb_build_object('treatment',p."taxTreatment",'rateBps',p."taxRateBps",'exemptionReason',p."exemptionReason",'shippingTaxable',p."shippingTaxable") OR
 doc."snapshot"->'lines' IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_object('orderItemId',l."orderItemId",'variantId',l."variantId",'sku',l."sku",'title',l."title",'quantity',l."quantity",'unitPrice',jsonb_build_object('amount',l."unitPrice"::text,'currency','IRR'),
 'discount',jsonb_build_object('amount',l."discount"::text,'currency','IRR'),'netAmount',jsonb_build_object('amount',l."netAmount"::text,'currency','IRR'),'tax',jsonb_build_object('amount',l."tax"::text,'currency','IRR'),'total',jsonb_build_object('amount',l."total"::text,'currency','IRR')) ORDER BY l."ordinal") FROM "InvoiceDocumentLine" l WHERE l."documentId" = target) OR
 (doc."snapshot"#>>'{quote,total,amount}') IS DISTINCT FROM doc."grandTotal"::text OR
 (doc."snapshot"#>>'{quote,subtotal,amount}') IS DISTINCT FROM doc."subtotal"::text OR
 (doc."snapshot"#>>'{quote,discount,amount}') IS DISTINCT FROM doc."discount"::text OR
 (doc."snapshot"#>>'{quote,shipping,amount}') IS DISTINCT FROM doc."shipping"::text OR
 (doc."snapshot"#>>'{quote,netAmount,amount}') IS DISTINCT FROM doc."netAmount"::text OR
 (doc."snapshot"#>>'{quote,tax,amount}') IS DISTINCT FROM doc."tax"::text THEN
  RAISE EXCEPTION 'Immutable invoice source, number, policy and financial evidence does not reconcile' USING ERRCODE = '23514';
 END IF; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION invoice_draft_reconcile() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE d "InvoiceDraft"%ROWTYPE; storage jsonb; actual jsonb; line_count integer; remaining numeric;
BEGIN
  SELECT * INTO d FROM "InvoiceDraft" WHERE "id" = NEW."id";
  SELECT "snapshot"->'storage' INTO storage FROM "InvoiceDraftRevision" WHERE "draftId" = d."id" AND "version" = d."version";
  SELECT count(*), sum("unitPrice"::numeric * "quantity" - "discount") INTO line_count, remaining FROM "InvoiceDraftLine" WHERE "draftId" = d."id";
  IF storage IS NULL OR line_count NOT BETWEEN 1 AND 50 OR remaining < d."globalDiscount" OR
    remaining - d."globalDiscount" + d."shippingAmount" - d."shippingDiscount" > 9223372036854775807 OR
    (SELECT count(*) FROM "InvoiceDraftRevision" WHERE "draftId" = d."id") <> d."version"::bigint + 1 THEN
    RAISE EXCEPTION 'Draft must retain bounded lines and contiguous revision evidence' USING ERRCODE = '23514';
  END IF;
  actual := jsonb_build_object('id',d."id",'version',d."version",'state',d."state",'source',d."source",'customerId',d."customerId",'buyerLabel',d."buyerLabel",
    'sourceOrderId',d."sourceOrderId",'sourceOrderVersion',d."sourceOrderVersion",'sourceOrderHash',d."sourceOrderHash",'address',d."addressSnapshot",'note',d."note",'globalDiscount',d."globalDiscount"::text,
    'shippingCode',d."shippingCode",'shippingTitle',d."shippingTitle",'shippingAmount',d."shippingAmount"::text,'shippingPolicyRevision',d."shippingPolicyRevision",'pricePolicyRevision',d."pricePolicyRevision",
    'quoteExpiresEpoch',CASE WHEN d."quoteExpiresAt" IS NULL THEN NULL ELSE (extract(epoch from d."quoteExpiresAt") * 1000)::bigint::text END,'policyRevisionId',d."policyRevisionId",
    'lines',(SELECT jsonb_agg(jsonb_build_object('variantId',l."variantId",'ordinal',l."ordinal",'sku',l."sku",'title',l."title",'quantity',l."quantity",'unitPrice',l."unitPrice"::text,'discount',l."discount"::text) ORDER BY l."ordinal") FROM "InvoiceDraftLine" l WHERE l."draftId" = d."id"));
  IF d."doorQuoteId" IS NOT NULL THEN actual := actual || jsonb_build_object('doorQuoteId',d."doorQuoteId"); END IF;
  IF d."shippingDiscount" > 0 THEN
    actual := actual || jsonb_build_object('shippingDiscount',d."shippingDiscount"::text);
  END IF;
  IF storage IS DISTINCT FROM actual THEN RAISE EXCEPTION 'Stored draft differs from immutable revision evidence' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;

COMMIT;
