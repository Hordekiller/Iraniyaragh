import type { ReceiptEvidencePage, ReceiptEvidencePageRequest } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export async function listReceiptEvidence(query: ReceiptEvidencePageRequest, signal?: AbortSignal): Promise<ReceiptEvidencePage> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return (await apiFetch<ReceiptEvidencePage>('/inventory/receipt-cost-evidence?' + params.toString(), {
    token: getAccessToken(), signal,
  })).data;
}
