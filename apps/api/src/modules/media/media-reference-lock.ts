import type { Prisma } from '@prisma/client';

// Preserve the shared lock for storefront category, shop and asset operations.
export async function lockMediaReferences(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064113, 1935892600)`;
}
