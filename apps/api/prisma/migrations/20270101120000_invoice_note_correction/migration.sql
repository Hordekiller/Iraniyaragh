-- The effective snapshot is the immutable sale plus exactly one replacement note.
CREATE TABLE "InvoiceNoteCorrection" (
  "documentId" TEXT NOT NULL REFERENCES "InvoiceDocument"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "number" TEXT NOT NULL UNIQUE,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "requestId" VARCHAR(100) NOT NULL CHECK (btrim("requestId") <> ''),
  "keyHash" CHAR(64) NOT NULL CHECK ("keyHash" ~ '^[a-f0-9]{64}$'),
  "reason" VARCHAR(500) NOT NULL CHECK (btrim("reason") <> ''),
  "note" VARCHAR(500) NOT NULL CHECK (btrim("note") <> ''),
  "deltaIrr" BIGINT NOT NULL DEFAULT 0 CHECK ("deltaIrr" = 0),
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("documentId", "version"),
  UNIQUE ("documentId", "actorId", "keyHash")
);
CREATE TRIGGER invoice_note_immutable BEFORE UPDATE OR DELETE ON "InvoiceNoteCorrection"
FOR EACH ROW EXECUTE FUNCTION invoice_draft_immutable();

CREATE FUNCTION invoice_note_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original_number text; prior_note text;
BEGIN
  SELECT "number", "snapshot"->>'note' INTO STRICT original_number, prior_note
    FROM "InvoiceDocument" WHERE "id" = NEW."documentId" FOR UPDATE;
  IF NEW."version" > 1 THEN
    SELECT "note" INTO STRICT prior_note FROM "InvoiceNoteCorrection"
      WHERE "documentId" = NEW."documentId" AND "version" = NEW."version" - 1;
  END IF;
  IF NEW."number" <> original_number || '-N' || NEW."version"::text OR NEW."note" IS NOT DISTINCT FROM prior_note THEN
    RAISE EXCEPTION 'Invalid note correction';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoice_note_chain_guard BEFORE INSERT ON "InvoiceNoteCorrection"
FOR EACH ROW EXECUTE FUNCTION invoice_note_chain();

-- Register without granting access to existing staff.
INSERT INTO "Permission" ("id","key","name","description","group","isActive","createdAt","updatedAt")
VALUES ('migration_permission_invoices_correct','invoices.correct','Correct issued invoice notes','Canonical invoices.correct permission.','invoices',true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "AuditLog" ("id","action","entityType","entityId","metadata","createdAt")
SELECT 'migration_audit_register_invoices_correct','permission.registered','Permission',"id",'{"source":"20270101120000_invoice_note_correction"}'::jsonb,CURRENT_TIMESTAMP
FROM "Permission" WHERE "key" = 'invoices.correct' ON CONFLICT ("id") DO NOTHING;
