import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import type { CostScope } from './inventory-cost-posting-api';

type Row = {
  sequence: number; version: number; method: 'FIFO' | 'MOVING_WEIGHTED_AVERAGE'; quantity: number;
  remainingIrr: string; acquiredIrr: string; cogsIrr: string; postedAt: string;
  opening: boolean; evidencedOpening: boolean; movementCount: number;
};

export type CostHistory = {
  scope: CostScope; balance: { onHand: number; reserved: number; version: number } | null;
  latestSequence: number | null; items: Row[]; nextBeforeSequence: number | null;
};
const integer = (v: unknown, minimum = 0): v is number => typeof v === 'number' && Number.isInteger(v) && v >= minimum && v <= 2147483647;
const amount = (v: unknown) => typeof v === 'string' && /^(0|[1-9][0-9]{0,18})(?![\s\S])/u.test(v) && BigInt(v) <= 9223372036854775807n;

export async function costHistory(scope: CostScope, signal: AbortSignal, beforeSequence?: number): Promise<CostHistory> {
  const query = new URLSearchParams({ ...scope, ...(beforeSequence === undefined ? {} : { beforeSequence: String(beforeSequence) }) });
  const { data } = await apiFetch<CostHistory>(`/settings/admin/inventory-cost-policy/posting-history?${query}`, {
    method: 'GET', token: getAccessToken(), signal,
  });
  const invalid = () => new Error('Unverified cost history');
  if (!data || !data.scope || Object.keys(scope).some(key => data.scope[key as keyof CostScope] !== scope[key as keyof CostScope]) ||
      (data.latestSequence !== null && !integer(data.latestSequence, 1)) ||
      (data.nextBeforeSequence !== null && !integer(data.nextBeforeSequence, 1)) ||
      !Array.isArray(data.items) || data.items.length > 20 ||
      (data.balance !== null && (!data.balance || !integer(data.balance.onHand) || !integer(data.balance.reserved) ||
        data.balance.reserved > data.balance.onHand || !integer(data.balance.version))) ||
      ((!data.balance || data.latestSequence === null) && (data.items.length || data.nextBeforeSequence !== null)) ||
      (!data.balance && data.latestSequence !== null)) throw invalid();
  let previous = beforeSequence ?? Infinity;
  for (const row of data.items) {
    if (!row || !integer(row.sequence, 1) || row.sequence >= previous || data.latestSequence === null || row.sequence > data.latestSequence ||
        !integer(row.version, 1) || !integer(row.quantity) || !integer(row.movementCount) ||
        !['FIFO', 'MOVING_WEIGHTED_AVERAGE'].includes(row.method) || ![row.remainingIrr, row.acquiredIrr, row.cogsIrr].every(amount) ||
        typeof row.opening !== 'boolean' || typeof row.evidencedOpening !== 'boolean' || (row.evidencedOpening && !row.opening) ||
        typeof row.postedAt !== 'string' || !Number.isFinite(Date.parse(row.postedAt))) throw invalid();
    previous = row.sequence;
  }
  if ((beforeSequence === undefined && data.latestSequence !== null && data.items[0]?.sequence !== data.latestSequence) ||
      (data.nextBeforeSequence !== null && (data.items.length !== 20 || data.nextBeforeSequence !== data.items.at(-1)?.sequence))) throw invalid();
  return data;
}
