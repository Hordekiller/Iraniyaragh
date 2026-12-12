-- CreateTable
CREATE TABLE "ProductComplementConfig" (
    "productId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ProductComplementConfig_pkey" PRIMARY KEY ("productId")
);

-- CreateTable
CREATE TABLE "ProductComplement" (
    "sourceId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProductComplement_pkey" PRIMARY KEY ("sourceId","targetId")
);

-- CreateIndex
CREATE INDEX "ProductComplement_targetId_idx" ON "ProductComplement"("targetId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductComplement_sourceId_position_key" ON "ProductComplement"("sourceId", "position");

-- AddForeignKey
ALTER TABLE "ProductComplementConfig" ADD CONSTRAINT "ProductComplementConfig_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductComplement" ADD CONSTRAINT "ProductComplement_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "ProductComplementConfig"("productId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductComplement" ADD CONSTRAINT "ProductComplement_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "ProductComplement" ADD CONSTRAINT "ProductComplement_distinct_products_check" CHECK ("sourceId" <> "targetId");
ALTER TABLE "ProductComplement" ADD CONSTRAINT "ProductComplement_position_check" CHECK ("position" >= 0 AND "position" < 6);
