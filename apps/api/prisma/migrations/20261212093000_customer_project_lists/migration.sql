-- CreateTable
CREATE TABLE "CustomerProjectList" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerProjectList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerProjectItem" (
    "projectId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "CustomerProjectItem_pkey" PRIMARY KEY ("projectId","variantId")
);

-- CreateIndex
CREATE INDEX "CustomerProjectList_customerId_updatedAt_idx" ON "CustomerProjectList"("customerId", "updatedAt");

-- CreateIndex
CREATE INDEX "CustomerProjectItem_variantId_idx" ON "CustomerProjectItem"("variantId");

-- AddForeignKey
ALTER TABLE "CustomerProjectList" ADD CONSTRAINT "CustomerProjectList_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProjectItem" ADD CONSTRAINT "CustomerProjectItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "CustomerProjectList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProjectItem" ADD CONSTRAINT "CustomerProjectItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CustomerProjectItem" ADD CONSTRAINT "CustomerProjectItem_quantity_check" CHECK ("quantity" BETWEEN 1 AND 999999);
