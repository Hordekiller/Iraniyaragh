import type { Prisma } from '@prisma/client';
import type { SalesSource } from '@iranyaragh/contracts';

export async function trackedSalesSource(tx: Prisma.TransactionClient, source?: SalesSource): Promise<SalesSource | null> {
  if (source !== 'TOROB' && source !== 'EMALLS') return null;
  const settings = await tx.salesChannelSetting.findUnique({ where: { channel: source }, select: { trackingEnabled: true } });
  return settings?.trackingEnabled ? source : null;
}
