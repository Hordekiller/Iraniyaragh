import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminReviewSummary } from '@iranyaragh/contracts';
import { ApiNetworkError } from '@/lib/api/client';
import { createReview, editReview, listReviews, moderateReview, replyToReview, reviewHistory, reviewProducts, verifyReview } from '@/lib/reviews/review-api';
import { ReviewsView } from './ReviewsView';

const auth = vi.hoisted(() => ({ user: { userId: 'u', permissions: ['reviews.read', 'reviews.moderate'] as string[] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/reviews/review-api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/reviews/review-api')>()),
  listReviews: vi.fn(), moderateReview: vi.fn(), replyToReview: vi.fn(), createReview: vi.fn(), editReview: vi.fn(),
  reviewHistory: vi.fn(), reviewProducts: vi.fn(), verifyReview: vi.fn(),
}));

const review = (over: Partial<AdminReviewSummary> = {}): AdminReviewSummary => ({
  id: 'r1', productId: 'p', productName: 'لولا', productSlug: 'hinge', customerName: 'احمد', rating: 4, title: null, body: 'کیفیت خوب بود',
  status: 'PENDING', version: 1, moderationNote: null, moderatedByName: null, moderatedAt: null, staffReply: null, staffRepliedByName: null, staffRepliedAt: null,
  orderId: 'o', source: 'CUSTOMER_ONLINE', verifiedPurchase: true, offlineReference: null, createdByName: null, publishedAt: null, createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T08:00:00.000Z', ...over,
});
const list = (items: AdminReviewSummary[]) => ({ items, pending: items.length, meta: { page: 1, pages: 1, total: items.length, perPage: 10 } });
const keyOf = (mock: typeof moderateReview, call: number) => vi.mocked(mock).mock.calls[call]![2];

describe('review moderation idempotency', () => {
  beforeEach(() => {
    auth.user.permissions = ['reviews.read', 'reviews.moderate'];
    vi.mocked(listReviews).mockReset().mockResolvedValue(list([review()]));
    vi.mocked(moderateReview).mockReset();
    vi.mocked(replyToReview).mockReset();
  });

  it('retries a lost response with the same key and a changed note with a new one', async () => {
    vi.mocked(moderateReview).mockRejectedValueOnce(new ApiNetworkError('lost')).mockRejectedValueOnce(new ApiNetworkError('lost')).mockResolvedValue(review({ status: 'REJECTED', version: 2 }));
    render(<ReviewsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'رد' }));
    const note = await screen.findByLabelText(/دلیل/);
    fireEvent.change(note, { target: { value: 'ناهمخوان با تجربه' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت' }));
    expect(await screen.findByText(/ممکن است ثبت شده باشد/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت' }));
    await waitFor(() => expect(moderateReview).toHaveBeenCalledTimes(2));
    expect(keyOf(moderateReview, 1)).toBe(keyOf(moderateReview, 0));
    fireEvent.change(note, { target: { value: 'دلیل دیگر برای رد' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت' }));
    await waitFor(() => expect(moderateReview).toHaveBeenCalledTimes(3));
    expect(keyOf(moderateReview, 2)).not.toBe(keyOf(moderateReview, 0));
  });

  it('uses a new key for a different dialog or a reloaded review version', async () => {
    vi.mocked(moderateReview).mockRejectedValue(new ApiNetworkError('lost'));
    render(<ReviewsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'تأیید و انتشار' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت' }));
    await screen.findByText(/ممکن است ثبت شده باشد/);
    fireEvent.click(screen.getByRole('button', { name: 'انصراف' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The same unchanged dialog reopened is the same command and replays.
    fireEvent.click(screen.getByRole('button', { name: 'تأیید و انتشار' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت' }));
    await waitFor(() => expect(moderateReview).toHaveBeenCalledTimes(2));
    expect(keyOf(moderateReview, 1)).toBe(keyOf(moderateReview, 0));
    // After the review changed (new version), the command is different.
    vi.mocked(listReviews).mockResolvedValue(list([review({ version: 2 })]));
    fireEvent.click(screen.getByRole('button', { name: 'انصراف' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'وضعیت' }));
    fireEvent.click(await screen.findByRole('option', { name: 'همه' }));
    await waitFor(() => expect(listReviews).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole('button', { name: 'تأیید و انتشار' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت' }));
    await waitFor(() => expect(moderateReview).toHaveBeenCalledTimes(3));
    expect(keyOf(moderateReview, 2)).not.toBe(keyOf(moderateReview, 0));
    expect(vi.mocked(moderateReview).mock.calls[2]![1]).toMatchObject({ expectedVersion: 2 });
  });

  it('keeps the reply key stable across a failed attempt and renews it after success', async () => {
    vi.mocked(listReviews).mockResolvedValue(list([review({ status: 'APPROVED', version: 3, publishedAt: '2026-11-02T08:00:00.000Z' })]));
    vi.mocked(replyToReview).mockRejectedValueOnce(new ApiNetworkError('lost')).mockResolvedValue(review({ status: 'APPROVED', version: 4 }));
    render(<ReviewsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'پاسخ' }));
    fireEvent.change(await screen.findByLabelText('متن پاسخ'), { target: { value: 'ممنون از نظرتان' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت' }));
    await screen.findByText(/ممکن است ثبت شده باشد/);
    fireEvent.click(screen.getByRole('button', { name: 'ثبت' }));
    await waitFor(() => expect(replyToReview).toHaveBeenCalledTimes(2));
    expect(vi.mocked(replyToReview).mock.calls[1]![2]).toBe(vi.mocked(replyToReview).mock.calls[0]![2]);
    expect(vi.mocked(replyToReview).mock.calls[1]![1]).toEqual({ expectedVersion: 3, reply: 'ممنون از نظرتان' });
  });
});

describe('staff review entry and evidence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user.permissions = ['reviews.read', 'reviews.moderate'];
    vi.mocked(listReviews).mockResolvedValue(list([review({ source: 'ADMIN_ENTERED_OFFLINE', verifiedPurchase: false, offlineReference: 'old', orderId: null })]));
  });

  it('selects the product by SKU, previews a decimal review and retries the same draft', async () => {
    vi.mocked(reviewProducts).mockResolvedValue([{ id: 'p', name: 'لولا', sku: 'HINGE-SKU' }]);
    vi.mocked(createReview).mockRejectedValueOnce(new ApiNetworkError('lost')).mockResolvedValueOnce({ data: { review: review({ status: 'DRAFT' }) } });
    render(<ReviewsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'ثبت نظر مشتری' }));
    const entry = within(await screen.findByRole('dialog', { name: 'ثبت نظر مشتری' }));
    fireEvent.change(entry.getByRole('combobox', { name: 'کالا' }), { target: { value: 'HINGE-SKU' } });
    fireEvent.click(await entry.findByRole('option', { name: /HINGE-SKU/u }));
    fireEvent.change(entry.getByLabelText('نام نمایشی مشتری'), { target: { value: 'نام مشتری' } });
    fireEvent.change(entry.getByLabelText('امتیاز از ۱ تا ۵'), { target: { value: '۴٫۸' } });
    fireEvent.change(entry.getByLabelText('عنوان (اختیاری)'), { target: { value: 'عنوان نظر' } });
    fireEvent.change(entry.getByLabelText('متن نظر'), { target: { value: 'متن آزمایشی برای نظر مشتری' } });
    expect(entry.getByRole('region', { name: 'پیش‌نمایش نظر' })).toHaveTextContent('عنوان نظر');
    fireEvent.click(entry.getByRole('button', { name: 'ذخیرهٔ پیش‌نویس' }));
    await entry.findByRole('alert');
    fireEvent.click(entry.getByRole('button', { name: 'ذخیرهٔ پیش‌نویس' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const calls = vi.mocked(createReview).mock.calls;
    expect(calls[0]).toEqual([{ productId: 'p', rating: 4.8, displayName: 'نام مشتری', title: 'عنوان نظر', body: 'متن آزمایشی برای نظر مشتری', draft: true }, expect.any(String)]);
    expect(calls[1]).toEqual(calls[0]);
  });

  it('attests a replacement reference explicitly and edits with the review version', async () => {
    vi.mocked(verifyReview).mockResolvedValue({ data: { review: review() } });
    vi.mocked(editReview).mockResolvedValue({ data: { review: review() } });
    render(<ReviewsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'مدرک و تأیید خرید' }));
    const evidence = within(await screen.findByRole('dialog'));
    fireEvent.change(evidence.getByLabelText('ارجاع داخلی مدرک خرید'), { target: { value: 'new-test-reference' } });
    fireEvent.click(evidence.getByRole('checkbox'));
    fireEvent.click(evidence.getByRole('button', { name: /^ذخیره$/u }));
    await waitFor(() => expect(verifyReview).toHaveBeenCalledWith('r1', { expectedVersion: 1, offlineReference: 'new-test-reference', verified: true }, expect.any(String)));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'ویرایش نظر' }));
    const entry = within(await screen.findByRole('dialog'));
    fireEvent.change(entry.getByLabelText('متن نظر'), { target: { value: 'متن تازه و معتبر نظر مشتری' } });
    fireEvent.click(entry.getByRole('button', { name: /^ذخیره$/u }));
    await waitFor(() => expect(editReview).toHaveBeenCalledWith('r1', expect.objectContaining({ expectedVersion: 1, body: 'متن تازه و معتبر نظر مشتری' }), expect.any(String)));
  });

  it('recovers from an unsuccessful product lookup and filters with the returned id', async () => {
    vi.mocked(reviewProducts).mockRejectedValueOnce(new ApiNetworkError('lookup failed'))
      .mockResolvedValueOnce([{ id: 'p1', name: 'لولا', sku: 'HINGE' }]);
    render(<ReviewsView />);
    const picker = await screen.findByRole('combobox', { name: 'کالا' });
    fireEvent.change(picker, { target: { value: 'unavailable' } });
    expect(await screen.findByText('جستجوی کالا ناموفق بود.')).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: 'HINGE' } });
    fireEvent.click(await screen.findByRole('option', { name: /HINGE/u }));
    await waitFor(() => expect(listReviews).toHaveBeenLastCalledWith(expect.objectContaining({ productId: 'p1', page: 1 }), expect.any(AbortSignal)));
    expect(screen.queryByText('جستجوی کالا ناموفق بود.')).not.toBeInTheDocument();
  });

  it('loads the audit history and requests the next page', async () => {
    vi.mocked(reviewHistory).mockResolvedValueOnce({ items: [{ id: 'event', action: 'review.admin_created', actorName: 'همکار آزمون', createdAt: '2026-12-01T09:00:00Z' }], hasMore: true })
      .mockResolvedValueOnce({ items: [], hasMore: false });
    render(<ReviewsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'تاریخچه' }));
    const history = within(await screen.findByRole('dialog'));
    expect(await history.findByText('ثبت نظر در مدیریت')).toBeInTheDocument();
    fireEvent.click(history.getByRole('button', { name: 'بعدی' }));
    expect(await history.findByText('رویدادی ثبت نشده است.')).toBeInTheDocument();
    expect(reviewHistory).toHaveBeenLastCalledWith('r1', 2, expect.any(AbortSignal));
  });
});
