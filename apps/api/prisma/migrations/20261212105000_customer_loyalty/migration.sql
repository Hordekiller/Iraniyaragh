-- CreateEnum
CREATE TYPE "LoyaltyEntryKind" AS ENUM ('PURCHASE', 'PURCHASE_REVERSAL', 'REFERRAL', 'REFERRAL_REVERSAL');

-- CreateTable
CREATE TABLE "LoyaltyPolicy" (
    "version" INTEGER NOT NULL,
    "purchaseUnitIrr" BIGINT,
    "referralBonus" INTEGER,
    "referralFloorIrr" BIGINT,
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyPolicy_pkey" PRIMARY KEY ("version")
);

-- CreateTable
CREATE TABLE "LoyaltyInvite" (
    "customerId" TEXT NOT NULL,
    "code" CHAR(32) NOT NULL,

    CONSTRAINT "LoyaltyInvite_pkey" PRIMARY KEY ("customerId")
);

-- CreateTable
CREATE TABLE "LoyaltyReferral" (
    "customerId" TEXT NOT NULL,
    "inviterId" TEXT NOT NULL,
    "policyVersion" INTEGER NOT NULL,
    "attributedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creditedPoints" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "LoyaltyReferral_pkey" PRIMARY KEY ("customerId")
);

-- CreateTable
CREATE TABLE "LoyaltyPurchase" (
    "paymentId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "netPaid" BIGINT NOT NULL,
    "points" BIGINT NOT NULL,

    CONSTRAINT "LoyaltyPurchase_pkey" PRIMARY KEY ("paymentId")
);

-- CreateTable
CREATE TABLE "LoyaltyEntry" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" "LoyaltyEntryKind" NOT NULL,
    "points" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LoyaltyPolicy_effectiveAt_version_idx" ON "LoyaltyPolicy"("effectiveAt", "version");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyInvite_code_key" ON "LoyaltyInvite"("code");

-- CreateIndex
CREATE INDEX "LoyaltyPurchase_customerId_netPaid_idx" ON "LoyaltyPurchase"("customerId", "netPaid");

-- CreateIndex
CREATE INDEX "LoyaltyEntry_customerId_createdAt_id_idx" ON "LoyaltyEntry"("customerId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyEntry_eventId_kind_key" ON "LoyaltyEntry"("eventId", "kind");

-- AddForeignKey
ALTER TABLE "LoyaltyInvite" ADD CONSTRAINT "LoyaltyInvite_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyReferral" ADD CONSTRAINT "LoyaltyReferral_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyReferral" ADD CONSTRAINT "LoyaltyReferral_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "LoyaltyInvite"("customerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyReferral" ADD CONSTRAINT "LoyaltyReferral_policyVersion_fkey" FOREIGN KEY ("policyVersion") REFERENCES "LoyaltyPolicy"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyPurchase" ADD CONSTRAINT "LoyaltyPurchase_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyPurchase" ADD CONSTRAINT "LoyaltyPurchase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyEntry" ADD CONSTRAINT "LoyaltyEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyEntry" ADD CONSTRAINT "LoyaltyEntry_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "OutboxEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "LoyaltyPolicy" ADD CONSTRAINT "LoyaltyPolicy_purchase_unit_positive"
  CHECK ("purchaseUnitIrr" IS NULL OR "purchaseUnitIrr" > 0),
  ADD CONSTRAINT "LoyaltyPolicy_referral_pair"
  CHECK (("referralBonus" IS NULL AND "referralFloorIrr" IS NULL)
    OR ("referralBonus" IS NOT NULL AND "referralBonus" > 0 AND "referralFloorIrr" IS NOT NULL AND "referralFloorIrr" > 0));
ALTER TABLE "LoyaltyReferral" ADD CONSTRAINT "LoyaltyReferral_not_self"
  CHECK ("customerId" <> "inviterId" AND "creditedPoints" >= 0);
ALTER TABLE "LoyaltyPurchase" ADD CONSTRAINT "LoyaltyPurchase_nonnegative"
  CHECK ("netPaid" >= 0 AND "points" >= 0);
ALTER TABLE "LoyaltyEntry" ADD CONSTRAINT "LoyaltyEntry_sign"
  CHECK (("kind" IN ('PURCHASE', 'REFERRAL') AND "points" > 0)
    OR ("kind" IN ('PURCHASE_REVERSAL', 'REFERRAL_REVERSAL') AND "points" < 0));
