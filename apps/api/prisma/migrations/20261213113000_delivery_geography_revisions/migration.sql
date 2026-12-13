CREATE TABLE "DeliveryGeographyRevision" (
  "version" INTEGER NOT NULL PRIMARY KEY CHECK ("version" > 0),
  "sourceUrl" VARCHAR(500) NOT NULL,
  "provinces" JSONB NOT NULL CHECK (jsonb_typeof("provinces") = 'array'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
