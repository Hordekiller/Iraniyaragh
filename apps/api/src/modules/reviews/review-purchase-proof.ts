import { Prisma } from '@prisma/client';

/** All callers alias ProductReview as "review". A legacy order reference alone is insufficient. */
export const verifiedPurchase = Prisma.sql`
  CASE WHEN review."source" = 'ADMIN_ENTERED_OFFLINE' THEN review."offlineVerifiedAt" IS NOT NULL
  ELSE EXISTS (
    SELECT 1 FROM "Order" AS purchase
    JOIN "Fulfillment" AS fulfillment ON fulfillment."orderId" = purchase."id"
    JOIN "OrderItem" AS item ON item."orderId" = purchase."id"
    JOIN "ProductVariant" AS variant ON variant."id" = item."variantId"
    WHERE purchase."id" = review."orderId"
      AND purchase."customerId" = review."customerId"
      AND variant."productId" = review."productId"
      AND fulfillment."status" = 'DELIVERED'
  ) END
`;

export async function verifiedReviewIds(db: Pick<Prisma.TransactionClient, '$queryRaw'>, rows: { id: string; orderId: string | null; offlineVerifiedAt: Date | null }[]) {
  const ids = rows.filter(row => row.orderId || row.offlineVerifiedAt).map(row => row.id);
  if (!ids.length) return new Set<string>();
  const matches = await db.$queryRaw<{ id: string }[]>`
    SELECT review."id" FROM "ProductReview" AS review
    WHERE review."id" IN (${Prisma.join(ids)}) AND (${verifiedPurchase})
  `;
  return new Set(matches.map(row => row.id));
}
