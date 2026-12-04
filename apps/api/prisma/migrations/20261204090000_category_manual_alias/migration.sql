CREATE TABLE "CategoryManualAlias" (
    "slug" TEXT PRIMARY KEY,
    "categoryId" TEXT NOT NULL,
    "evidence" VARCHAR(500) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" VARCHAR(500),
    CONSTRAINT "CategoryManualAlias_categoryId_fkey"
        FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "CategoryManualAlias_categoryId_idx" ON "CategoryManualAlias"("categoryId");
