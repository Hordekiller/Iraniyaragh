-- CreateEnum
CREATE TYPE "CommerceWatchKind" AS ENUM ('STOCK', 'PRICE');

-- CreateTable
CREATE TABLE "CommerceAlertSettings" (
    "id" VARCHAR(24) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "stockEnabled" BOOLEAN NOT NULL DEFAULT false,
    "priceEnabled" BOOLEAN NOT NULL DEFAULT false,
    "cartDelayMinutes" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommerceAlertSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommerceAlertPreference" (
    "userId" TEXT NOT NULL,
    "cart" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "CommerceAlertPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "CommerceWatch" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "kind" "CommerceWatchKind" NOT NULL,
    "quotedPrice" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommerceWatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommerceWatch_kind_createdAt_id_idx" ON "CommerceWatch"("kind", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CommerceWatch_userId_variantId_kind_key" ON "CommerceWatch"("userId", "variantId", "kind");

-- AddForeignKey
ALTER TABLE "CommerceAlertPreference" ADD CONSTRAINT "CommerceAlertPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceWatch" ADD CONSTRAINT "CommerceWatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommerceWatch" ADD CONSTRAINT "CommerceWatch_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CommerceAlertSettings" ADD CONSTRAINT "CommerceAlertSettings_cart_delay_check" CHECK ("cartDelayMinutes" IS NULL OR "cartDelayMinutes" BETWEEN 15 AND 43200);
ALTER TABLE "CommerceWatch" ADD CONSTRAINT "CommerceWatch_threshold_check" CHECK (("kind" = 'PRICE' AND "quotedPrice" IS NOT NULL) OR ("kind" = 'STOCK' AND "quotedPrice" IS NULL));
