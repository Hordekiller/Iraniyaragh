import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';
import type { DocumentReviewDetail } from '@/lib/shipments/shipping-document-review-api';
import { ShippingDocumentReviewPanel } from '../ShippingDocumentReviewPanel';
import { buildDocumentReview, emptyDocumentReview } from '../document-review-input';

const api = vi.hoisted(() => ({ current: vi.fn(), record: vi.fn() }));
vi.mock('@/lib/shipments/shipping-document-review-api', async imported => ({ ...await imported<typeof import('@/lib/shipments/shipping-document-review-api')>(), shippingDocumentReviewApi: api }));
const detail: DocumentReviewDetail = {
  evidence: { id: 'm1', orderId: 'o1', fulfillmentId: 'f1', shipmentId: null, revision: 3, isCurrent: true,
    goodsWeightGrams: 250, packagingWeightGrams: 20, grossWeightGrams: 270, outerLengthMm: 100, outerWidthMm: 50, outerHeightMm: 40,
    measuredAt: '2025-01-01T10:00:00.000Z', weighingReference: 'weight-ref', carrier: 'post', carrierCostRial: '1000',
    carrierCostReference: 'receipt-ref', carrierCostRecordedAt: '2025-01-01T11:00:00.000Z', packagingCostRial: '0',
    packagingCostReference: 'zero-ref', packagingCostRecordedAt: '2025-01-01T11:00:00.000Z', measurementActorId: 'weigher', completeCostsRecorded: true },
  review: null, providerVerified: false, financialAdjustmentAuthorized: false,
};
const reviewed = { ...detail, review: { id: 'r1', orderId: 'o1', evidenceRevisionId: 'm1', revision: 1, status: 'STAFF_DOCUMENTS_ATTESTED' as const,
  documentsInspected: true, nonOverlappingCostsConfirmed: true, documentedZeroConfirmed: true, createdAt: '2025-01-01T12:00:00.000Z',
  providerVerified: false as const, financialAdjustmentAuthorized: false as const, reviewReference: 'review-ref', carrierReceiptIdentifier: 'RECEIPT-1',
  recordedReason: 'looked', reviewerId: 'reviewer' } };
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function select(name: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'تصمیم مستقل بازبینی' }));
  fireEvent.click(screen.getByRole('option', { name }));
}
async function load() {
  fireEvent.click(screen.getByRole('button', { name: 'دریافت مستندات نسخه فعلی (خصوصی)' }));
  await screen.findByText('نسخه فعلی وزن‌کشی: 3');
}
function attest() {
  select('گواهی مشاهده مستندات (بدون تأیید خارجی)');
  change('مرجع بازبینی', 'review-ref'); change('علت تصمیم', 'looked');
  change('شناسه یکتای رسید حامل (حروف لاتین بزرگ)', 'RECEIPT-1');
  fireEvent.click(screen.getByLabelText('اسناد هزینه را بررسی کرده‌ام'));
  fireEvent.click(screen.getByLabelText('تأیید می‌کنم هزینه حامل و بسته‌بندی هم‌پوشانی ندارند'));
}
describe('documentary independent reviewer', () => {
  beforeEach(() => {
    vi.resetAllMocks(); api.current.mockResolvedValue(detail); api.record.mockResolvedValue(reviewed.review);
  });
  it('only reads private current evidence on explicit action and displays documented zero and prior nonfinancial attestation', async () => {
    api.current.mockResolvedValueOnce(reviewed);
    render(<ShippingDocumentReviewPanel orderId="o1" actorId="reviewer" />);
    expect(api.current).not.toHaveBeenCalled();
    await load();
    expect(screen.getByText('هزینه ثبت‌شده بسته‌بندی: ۰ ریال · مرجع: zero-ref', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/نسخه بازبینی 1 · مستندات توسط کارمند گواهی شده/)).toBeInTheDocument();
    expect(screen.getByText(/شناسه رسید حامل: RECEIPT-1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'بستن مستندات خصوصی' }));
    expect(screen.queryByText(/شناسه رسید حامل: RECEIPT-1/)).not.toBeInTheDocument();
  });
  it('requires documented zero confirmation and retries unresolved submission with exact revision, body and key', async () => {
    api.record.mockRejectedValueOnce(new Error('offline'));
    api.current.mockResolvedValueOnce(detail).mockResolvedValueOnce(reviewed);
    render(<ShippingDocumentReviewPanel orderId="o1" actorId="reviewer" />);
    await load(); attest();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نظر مستند مستقل' }));
    expect(await screen.findByText('تصمیم، مستندات و تأییدهای لازم را به‌صورت دقیق وارد کنید.')).toBeInTheDocument();
    expect(api.record).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('مبلغ صفر مستند است، نه هزینه نامشخص'));
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نظر مستند مستقل' }));
    expect(await screen.findByText('offline')).toBeInTheDocument();
    expect(screen.getByLabelText('علت تصمیم')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'تلاش مجدد همان بازبینی' }));
    expect(await screen.findByText('نظر مستند ثبت شد؛ تأیید حامل یا مجوز مالی نیست.')).toBeInTheDocument();
    expect(api.record.mock.calls[0].slice(0,4)).toEqual(api.record.mock.calls[1].slice(0,4));
    expect(api.record.mock.calls[0].slice(0,3)).toEqual(['o1',3,{ expectedReviewRevision: null, decision: 'STAFF_DOCUMENTS_ATTESTED', carrierReceiptIdentifier: 'RECEIPT-1',
      reviewReference: 'review-ref', documentsInspected: true, nonOverlappingCostsConfirmed: true, documentedZeroConfirmed: true, reason: 'looked' }]);
    await waitFor(() => expect(api.current).toHaveBeenCalledTimes(2));
  });
  it('prevents self-review and rejects incomplete costs only with neutral flags', async () => {
    const view = render(<ShippingDocumentReviewPanel orderId="o1" actorId="weigher" />);
    await load();
    expect(screen.getByText('ثبت‌کننده وزن‌کشی نمی‌تواند همان مستندات را بازبینی کند.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ثبت نظر مستند مستقل' })).not.toBeInTheDocument();
    view.unmount();
    api.current.mockResolvedValueOnce({ ...detail, evidence: { ...detail.evidence, carrierCostRial: null, completeCostsRecorded: false } });
    api.record.mockResolvedValueOnce({ ...reviewed.review, status: 'REJECTED' });
    render(<ShippingDocumentReviewPanel orderId="o1" actorId="reviewer" />);
    await load();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'تصمیم مستقل بازبینی' }));
    expect(screen.getByRole('option', { name: 'گواهی مشاهده مستندات (بدون تأیید خارجی)' })).toHaveAttribute('aria-disabled','true');
    fireEvent.click(screen.getByRole('option', { name: 'رد مستندات' }));
    change('علت تصمیم', 'incomplete');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نظر مستند مستقل' }));
    await screen.findByText('نظر مستند ثبت شد؛ تأیید حامل یا مجوز مالی نیست.');
    expect(api.record.mock.calls.at(-1)?.[2]).toEqual({ expectedReviewRevision: null, decision: 'REJECTED', carrierReceiptIdentifier: null, reviewReference: null,
      documentsInspected: false, nonOverlappingCostsConfirmed: false, documentedZeroConfirmed: false, reason: 'incomplete' });
  });
  it('does not disclose stale/mismatched private evidence and distinguishes missing measurement', async () => {
    api.current.mockResolvedValueOnce({ ...detail, evidence: { ...detail.evidence, isCurrent: false } })
      .mockRejectedValueOnce(new ApiClientError({ code: 'NOT_FOUND', statusCode: 404, requestId: 'r', message: 'missing' }));
    render(<ShippingDocumentReviewPanel orderId="o1" actorId="reviewer" />);
    fireEvent.click(screen.getByRole('button', { name: 'دریافت مستندات نسخه فعلی (خصوصی)' }));
    expect(await screen.findByText('مرجع فعلی بررسی معتبر نیست؛ دوباره دریافت کنید.')).toBeInTheDocument();
    expect(screen.queryByText(/مرجع وزن‌کشی:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'دریافت مستندات نسخه فعلی (خصوصی)' }));
    expect(await screen.findByText('هنوز وزن‌کشی ثبت نشده است.')).toBeInTheDocument();
  });
  it('requires a new explicit review after stale conflict, not an automatic new command', async () => {
    api.record.mockRejectedValueOnce(new ApiClientError({ code: 'SHIPPING_DOCUMENT_REVIEW_CONFLICT', statusCode: 409, requestId: 'r', message: 'conflict' }));
    api.current.mockResolvedValueOnce(detail).mockResolvedValueOnce({ ...detail, evidence: { ...detail.evidence, revision: 4 } });
    render(<ShippingDocumentReviewPanel orderId="o1" actorId="reviewer" />);
    await load(); select('رد مستندات'); change('علت تصمیم', 'incomplete');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت نظر مستند مستقل' }));
    expect(await screen.findByText('نسخه فعلی وزن‌کشی: 4')).toBeInTheDocument();
    expect(api.record).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'ثبت نظر مستند مستقل' })).toBeDisabled();
  });
  it('validates canonical references, current independent review and complete explicit flags without financial inputs', () => {
    const draft = { ...emptyDocumentReview(), decision: 'STAFF_DOCUMENTS_ATTESTED' as const, receipt: 'RECEIPT-1', reference: 'review-ref', reason: 'checked',
      documentsInspected: true, nonOverlappingCostsConfirmed: true, documentedZeroConfirmed: true };
    expect(buildDocumentReview(reviewed,'reviewer',draft).expectedReviewRevision).toBe(1);
    for(const invalid of [{...draft,receipt:'receipt-lower'}, {...draft,reference:'bad ref'}, {...draft,reason:' '}, {...draft,receipt:''}, {...draft,reference:''},
      {...draft,documentsInspected:false}, {...draft,nonOverlappingCostsConfirmed:false},{...draft,documentedZeroConfirmed:false}]) expect(()=>buildDocumentReview(detail,'reviewer',invalid)).toThrow();
    expect(()=>buildDocumentReview(detail,'weigher',draft)).toThrow();
    expect(()=>buildDocumentReview({...detail,evidence:{...detail.evidence,isCurrent:false}},'reviewer',draft)).toThrow();
    expect(()=>buildDocumentReview({...detail,evidence:{...detail.evidence,completeCostsRecorded:false}},'reviewer',draft)).toThrow();
    expect(buildDocumentReview({...detail,evidence:{...detail.evidence,packagingCostRial:'50'}},'reviewer',{...draft,documentedZeroConfirmed:false}).documentedZeroConfirmed).toBe(false);
  });
});
