import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { executePackageCommand, listShippingPackages, readShippingPackage } from './shipping-packages-api';
import type { ShippingPackageDraftInput } from '@iranyaragh/contracts';
vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'staff-token' }));
const body: ShippingPackageDraftInput = { expectedRevision: null, reason: 'measured', title: 'box', emptyWeightGrams: 50, maxGrossWeightGrams: 2000, innerLengthMm: 100, innerWidthMm: 100, innerHeightMm: 100, outerLengthMm: 110, outerWidthMm: 110, outerHeightMm: 110, allowedClasses: ['STANDARD'], protectsFragile: false, costRial: null, costEvidenceReference: null, measuredAt: '2026-01-01T10:00:00Z' };
const signal = new AbortController().signal;
describe('staff package API', () => {
  beforeEach(() => vi.mocked(apiFetch).mockReset());
  it('uses cursor pagination and staff detail endpoint with the access token', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ data: { items: [], nextAfterCode: 'next' } }).mockResolvedValueOnce({ data: { items: [], nextAfterCode: null } }).mockResolvedValueOnce({ data: { package: { id: 'p' } } });
    expect(await listShippingPackages(null, signal)).toEqual({ items: [], nextAfterCode: 'next' });
    expect(await listShippingPackages('next', signal)).toEqual({ items: [], nextAfterCode: null });
    expect(await readShippingPackage('box-1', signal)).toEqual({ id: 'p' });
    expect(apiFetch).toHaveBeenNthCalledWith(1, '/settings/admin/shipping-packages?limit=25', { token: 'staff-token', signal });
    expect(apiFetch).toHaveBeenNthCalledWith(2, '/settings/admin/shipping-packages?limit=25&afterCode=next', { token: 'staff-token', signal });
    expect(apiFetch).toHaveBeenNthCalledWith(3, '/settings/admin/shipping-packages/box-1', { token: 'staff-token', signal });
  });
  it('sends versioned draft and status commands with original idempotency keys', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: { package: { id: 'p' } } });
    await executePackageCommand({ code: 'box-1', key: 'key-1', action: 'draft', body }, signal);
    expect(apiFetch).toHaveBeenCalledWith('/settings/admin/shipping-packages/box-1/draft', { method: 'PUT', token: 'staff-token', headers: { 'Idempotency-Key': 'key-1' }, body, signal });
    const transition = { expectedRevision: 2, reason: 'reviewed' };
    await executePackageCommand({ code: 'box-1', key: 'key-2', action: 'approve', body: transition }, signal);
    expect(apiFetch).toHaveBeenCalledWith('/settings/admin/shipping-packages/box-1/approve', { method: 'POST', token: 'staff-token', headers: { 'Idempotency-Key': 'key-2' }, body: transition, signal });
  });
});
