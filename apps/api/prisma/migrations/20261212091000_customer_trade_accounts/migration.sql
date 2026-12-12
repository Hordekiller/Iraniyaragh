-- CreateEnum
CREATE TYPE "CustomerTradeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED');

-- CreateTable
CREATE TABLE "CustomerTradeAccount" (
    "customerId" TEXT NOT NULL,
    "businessName" VARCHAR(120) NOT NULL,
    "status" "CustomerTradeStatus" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "CustomerTradeAccount_pkey" PRIMARY KEY ("customerId")
);

-- CreateIndex
CREATE INDEX "CustomerTradeAccount_status_submittedAt_idx" ON "CustomerTradeAccount"("status", "submittedAt");

-- AddForeignKey
ALTER TABLE "CustomerTradeAccount" ADD CONSTRAINT "CustomerTradeAccount_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
