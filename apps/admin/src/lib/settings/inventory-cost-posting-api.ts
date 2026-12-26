import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export type CostOpeningEvidence = { openingStocktakeItemId: string; historyVerified: true };
export type CostScope = { warehouseId: string; locationId: string; variantId: string };
type Posted = { sequence: number; version: number; method: string; quantity: number; remainingIrr: string; acquiredIrr: string; cogsIrr: string; postedAt: string; opening?: boolean; evidencedOpening?: boolean };
export type CostPosting = {
  state: 'BLOCKED' | 'DISABLED' | 'READY' | 'POSTED';
  reason?: string; posted: Posted | null; version?: number; method?: string; opening?: boolean; evidencedOpening?: boolean;
  remainingIrr?: string; acquiredIrr?: string; cogsIrr?: string; approval?: string | null;
};
const exactAmount = (value: unknown) => typeof value === 'string' && /^(0|[1-9][0-9]{0,18})(?![\s\S])/u.test(value);
const version = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const method = (value: unknown) => value === 'FIFO' || value === 'MOVING_WEIGHTED_AVERAGE';

export async function costPosting(scope: CostScope, signal: AbortSignal, approval?: string, openingEvidence?: CostOpeningEvidence): Promise<CostPosting> {
  const { data } = await apiFetch<CostPosting>('/settings/admin/inventory-cost-policy/posting', {
    method: 'POST', token: getAccessToken(), signal, body: { ...scope, ...(approval ? { approval } : {}), ...openingEvidence },
  });
  if (!data || !['BLOCKED','DISABLED','READY','POSTED'].includes(data.state) || data.posted === undefined) throw new Error('Unverified posting response');
  const p = data.posted;
  if (p && (!version(p.sequence) || !version(p.version) || !method(p.method) || !Number.isSafeInteger(p.quantity) || p.quantity < 0 ||
    ![p.remainingIrr,p.acquiredIrr,p.cogsIrr].every(exactAmount) || !Number.isFinite(Date.parse(p.postedAt)))) throw new Error('Unverified posting snapshot');
  if (data.state === 'POSTED' && (!approval || !p || (openingEvidence && (!p.opening || !p.evidencedOpening)))) throw new Error('Unverified posting confirmation');
  if (data.state === 'BLOCKED' && typeof data.reason !== 'string') throw new Error('Unverified posting blocker');
  if (data.state === 'READY' || data.state === 'DISABLED') {
    if (!version(data.version) || !method(data.method) || typeof data.opening !== 'boolean' || (data.evidencedOpening === true && !data.opening) || (openingEvidence && data.evidencedOpening !== true) || ![data.remainingIrr,data.acquiredIrr,data.cogsIrr].every(exactAmount) ||
      (data.state === 'READY' ? !/^[0-9a-f]{64}(?![\s\S])/u.test(data.approval ?? '') : data.approval !== null)) throw new Error('Unverified cutoff preview');
  }
  return data;
}
