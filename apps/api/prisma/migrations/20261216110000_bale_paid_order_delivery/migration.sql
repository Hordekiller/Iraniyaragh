CREATE TABLE "BalePaidOrderDelivery" (
    "orderId" TEXT NOT NULL,
    "nextPart" INTEGER NOT NULL DEFAULT 0,
    "digest" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BalePaidOrderDelivery_pkey" PRIMARY KEY ("orderId"),
    CONSTRAINT "BalePaidOrderDelivery_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
