import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReceiptEvidencePage } from '@iranyaragh/contracts';
import { ReceiptEvidencePanel } from '../ReceiptEvidencePanel';
import { listReceiptEvidence } from '@/lib/inventory/receipt-evidence-api';

vi.mock('@/lib/inventory/receipt-evidence-api', () => ({ listReceiptEvidence: vi.fn() }));
const scope = { warehouseId: 'warehouse-1', variantId: 'variant-1', locationId: 'location-1' };
const response: ReceiptEvidencePage = { currentCostBlockers: ['METHOD_REQUIRED'], valuationEnabled: false, source: 'INVENTORY_MOVEMENT_RECEIPT_EVIDENCE',
  scope: { ...scope, from: '2026-01-01T00:00:00.000Z', toExclusive: '2026-01-02T00:00:00.000Z' },
  offset: 0, limit: 50, hasMore: true, recordedPageCount: 0, evidenceRequiredPageCount: 1,
  items: [{ movementId: 'movement-a', movementType: 'RECEIPT', createdAt: '2026-01-01T00:00:00.000Z', status: 'EVIDENCE_REQUIRED', reason: 'MISSING_RECEIPT_LINE' }] };
function dates(end: string) {
  fireEvent.change(screen.getByLabelText(/شروع \(UTC\)/), { target: { value: '2026-01-01' } });
  fireEvent.change(screen.getByLabelText(/پایان، بدون احتساب این روز \(UTC\)/), { target: { value: end } });
  fireEvent.click(screen.getByRole('button', { name: 'بررسی شواهد' }));
}
describe('ReceiptEvidencePanel', () => {
  beforeEach(() => vi.clearAllMocks());
  it('requires a submitted scope, presents status only, and paginates using the same submitted scope', async () => {
    vi.mocked(listReceiptEvidence).mockResolvedValueOnce(response).mockResolvedValueOnce({ ...response, offset: 50, hasMore: false });
    render(<ReceiptEvidencePanel initialScope={scope} />);
    expect(listReceiptEvidence).not.toHaveBeenCalled();
    dates('2026-01-02');
    expect(await screen.findByText(/روش بهای موجودی ثبت نشده/)).toBeVisible();
    expect(await screen.findByText('سند متصل به رسید یافت نشد')).toBeVisible();
    expect(screen.getByText(/ارزش‌گذاری مالی غیرفعال است/)).toBeVisible();
    expect(listReceiptEvidence).toHaveBeenCalledWith({ ...scope, from: response.scope.from,
      toExclusive: response.scope.toExclusive, limit: 50, offset: 0 }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await waitFor(() => expect(listReceiptEvidence).toHaveBeenCalledWith(expect.objectContaining({ offset: 50, warehouseId: scope.warehouseId, variantId: scope.variantId }), expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeDisabled());
  });
  it('covers optional location, recorded and missing reasons, the pagination ceiling and previous page', async () => {
    const capped: ReceiptEvidencePage = { ...response, offset: 50_000,
      items: [
        { ...response.items[0], status: 'PURCHASE_RECEIPT_COST_RECORDED', reason: null },
        { ...response.items[0], movementId: 'unknown', reason: null },
      ] };
    vi.mocked(listReceiptEvidence).mockResolvedValueOnce(capped).mockResolvedValueOnce({ ...response, offset: 49_950,
      items: [], hasMore: false, recordedPageCount: 0, evidenceRequiredPageCount: 0 });
    render(<ReceiptEvidencePanel initialScope={{ warehouseId: '', variantId: '', locationId: 'old' }} />);
    fireEvent.change(screen.getByLabelText(/کد انبار گزارش/), { target: { value: 'warehouse-1' } });
    fireEvent.change(screen.getByLabelText(/کد SKU گزارش/), { target: { value: 'variant-1' } });
    fireEvent.change(screen.getByLabelText(/کد مکان گزارش/), { target: { value: '' } });
    dates('2026-01-02');
    expect(await screen.findByText('سند بهای خرید ثبت شده')).toBeVisible();
    expect(screen.getByText('نیازمند شواهد')).toBeVisible();
    expect(screen.getByText(/سقف صفحه‌بندی رسیده است/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeDisabled();
    expect(listReceiptEvidence).toHaveBeenCalledWith(expect.objectContaining({ locationId: undefined }), expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'صفحه قبل' }));
    expect(await screen.findByText(/در این محدوده و صفحه گردشی یافت نشد/)).toBeVisible();
  });
  it('shows a read failure rather than an empty result', async () => {
    vi.mocked(listReceiptEvidence).mockRejectedValueOnce(new Error('network failure'));
    render(<ReceiptEvidencePanel initialScope={scope} />);
    dates('2026-01-02');
    expect(await screen.findByText('خواندن شواهد بهای خرید ناموفق بود.')).toBeVisible();
    expect(screen.queryByText(/در این محدوده و صفحه گردشی یافت نشد/)).not.toBeInTheDocument();
  });
  it('does not request an invalid range', () => {
    render(<ReceiptEvidencePanel initialScope={scope} />);
    dates('2026-03-01');
    expect(screen.getByText(/بازه معتبر حداکثر ۳۱ روز/)).toBeVisible();
    expect(listReceiptEvidence).not.toHaveBeenCalled();
  });
});
