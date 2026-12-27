-- Private image bytes only, linked to one conversation message. No public rendition.
CREATE TABLE "SupportChatImage" (
  "messageId" TEXT NOT NULL PRIMARY KEY REFERENCES "SupportChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "bytes" BYTEA NOT NULL,
  "uploadDigest" VARCHAR(64) NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  CONSTRAINT "SupportChatImage_bounded" CHECK (
    octet_length("bytes") BETWEEN 4 AND 262144
    AND substring("bytes" FROM 1 FOR 3) = decode('ffd8ff', 'hex')
    AND "uploadDigest" ~ '^[0-9a-f]{64}$'
    AND "width" BETWEEN 1 AND 1024 AND "height" BETWEEN 1 AND 1024
  )
);
