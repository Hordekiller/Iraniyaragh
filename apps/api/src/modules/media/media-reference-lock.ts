import type { Prisma } from '@prisma/client';

// At Read Committed, reference checks after this lock see the previous writer's commit.
export async function lockMediaReferences(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064113, 1935892600)`;
}
