import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShippingPackageDetail } from '@iranyaragh/contracts';
import { PackageCatalogSection } from './PackageCatalogSection';
import { ApiClientError, ApiNetworkError } from '@/lib/api/client';
import { executePackageCommand, listShippingPackages, readShippingPackage } from '@/lib/settings/shipping-packages-api';

vi.mock('@/lib/settings/shipping-packages-api', () => ({ executePackageCommand: vi.fn(), listShippingPackages: vi.fn(), readShippingPackage: vi.fn() }));
const detail: ShippingPackageDetail = { id: 'p1', code: 'box-1', title: 'کارتن نمونه', revision: 3, status: 'DRAFT', createdAt: '2026-01-01T00:00:00Z', measuredAt: '2026-01-01T00:00:00Z', emptyWeightGrams: 50, maxGrossWeightGrams: 1000, innerLengthMm: 100, innerWidthMm: 100, innerHeightMm: 100, outerLengthMm: 110, outerWidthMm: 110, outerHeightMm: 110, allowedClasses: ['STANDARD'], protectsFragile: false, costRial: '0', costKnown: true, costEvidenceReference: 'receipt/1', evidenceTracked: true, recordedReason: 'اندازه واقعی', recordedActorId: 'staff-1', physicalApproved: false, quoteEligible: false };
const summary = { ...detail, costEvidenceReference: undefined, recordedReason: undefined, recordedActorId: undefined, evidenceTracked: undefined };
function packagePage(canManage = true, canApprove = true) { return render(<PackageCatalogSection canManage={canManage} canApprove={canApprove} />); }
async function open() { fireEvent.click(await screen.findByRole('button', { name: 'جزئیات box-1' })); await screen.findByText('receipt/1'); }
function change(label: string, value: string) { fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } }); }
async function fillDraft() {
  fireEvent.click(await screen.findByRole('button', { name: 'بسته‌بندی جدید' }));
  change('کد بسته‌بندی', 'box-2'); change('عنوان بسته‌بندی', 'جعبه جدید'); change('وزن بسته خالی', '۵۰'); change('حداکثر وزن ناخالص', '1000');
  for (const axis of ['طول', 'عرض', 'ارتفاع']) { change(`${axis} داخلی`, '100'); change(`${axis} خارجی`, '110'); }
  change('زمان واقعی اندازه‌گیری', '2026-01-01T10:00'); change('دلیل ثبت پیش‌نویس', 'اندازه‌گیری واقعی');
  fireEvent.click(screen.getByRole('checkbox', { name: 'عادی' }));
}
function approveForm(action = 'تأیید فیزیکی این نسخه') {
  fireEvent.click(screen.getByRole('button', { name: action }));
  change('دلیل عملیات', 'اندازه‌گیری بررسی شد');
  fireEvent.click(screen.getByRole('checkbox', { name: 'این نسخه و اقدام را بررسی و تأیید کردم' }));
}

describe('Package catalog section', () => {
  beforeEach(() => {
    vi.mocked(listShippingPackages).mockReset().mockResolvedValue({ items: [summary], nextAfterCode: null });
    vi.mocked(readShippingPackage).mockReset().mockResolvedValue(detail);
    vi.mocked(executePackageCommand).mockReset().mockResolvedValue(summary);
  });
  it('only loads evidence in detail and hides all mutations from read-only staff', async () => {
    packagePage(false, false);
    await screen.findByText(/کارتن نمونه/);
    expect(screen.queryByText('receipt/1')).not.toBeInTheDocument();
    expect(readShippingPackage).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'بسته‌بندی جدید' })).not.toBeInTheDocument();
    await open();
    expect(screen.getByText('receipt/1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تأیید فیزیکی این نسخه' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'پیش‌نویس اندازه‌گیری جدید' })).not.toBeInTheDocument();
    expect(screen.getByText(/حتی بستهٔ تأییدشده/)).toBeInTheDocument();
  });
  it('creates a measured new draft with unknown cost and no checkout activation', async () => {
    packagePage(true, false); await fillDraft();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت پیش‌نویس' }));
    await screen.findByText(/دستور ثبت شد/);
    expect(executePackageCommand).toHaveBeenCalledWith({ code: 'box-2', key: expect.stringMatching(/^package-/), action: 'draft', body: { expectedRevision: null, title: 'جعبه جدید', reason: 'اندازه‌گیری واقعی', emptyWeightGrams: 50, maxGrossWeightGrams: 1000, innerLengthMm: 100, innerWidthMm: 100, innerHeightMm: 100, outerLengthMm: 110, outerWidthMm: 110, outerHeightMm: 110, allowedClasses: ['STANDARD'], protectsFragile: false, costRial: null, costEvidenceReference: null, measuredAt: expect.stringMatching(/Z$/) } }, expect.any(AbortSignal));
    expect(readShippingPackage).toHaveBeenLastCalledWith('box-2', expect.any(AbortSignal));
  });
  it('requires evidence even for explicit zero, stores zero only with evidence', async () => {
    packagePage(); await fillDraft();
    fireEvent.click(screen.getByRole('checkbox', { name: 'هزینهٔ بسته‌بندی با مدرک معتبر مشخص است' })); change('هزینهٔ مستند بسته‌بندی', '0');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت پیش‌نویس' }));
    expect(await screen.findByText(/هزینهٔ معتبر ریالی/)).toBeInTheDocument(); expect(executePackageCommand).not.toHaveBeenCalled();
    change('شناسهٔ غیرحساس مدرک هزینه', 'invoice/100'); fireEvent.click(screen.getByRole('button', { name: 'ثبت پیش‌نویس' }));
    await waitFor(() => expect(executePackageCommand).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ costRial: '0', costEvidenceReference: 'invoice/100' }) }), expect.any(AbortSignal)));
  });
  it('never copies unverified measurements into a replacement draft', async () => {
    packagePage(); await open(); fireEvent.click(screen.getByRole('button', { name: 'پیش‌نویس اندازه‌گیری جدید' }));
    expect(screen.getByLabelText(/کد بسته‌بندی/)).toBeDisabled(); expect(screen.getByLabelText(/وزن بسته خالی/)).toHaveValue('');
    expect(screen.getByRole('checkbox', { name: 'هزینهٔ بسته‌بندی با مدرک معتبر مشخص است' })).not.toBeChecked();
    expect(screen.getByText(/ثبت نسخهٔ جدید، تأیید قبلی/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت پیش‌نویس' })); expect(executePackageCommand).not.toHaveBeenCalled();
  });
  it('approves exact tracked draft independently of management permission and reloads current state', async () => {
    packagePage(false, true); await open(); approveForm();
    vi.mocked(readShippingPackage).mockResolvedValue({ ...detail, revision: 5, status: 'RETIRED' });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت تأیید فیزیکی' }));
    await screen.findByText(/دستور ثبت شد/); await screen.findByText(/نسخه 5/);
    expect(executePackageCommand).toHaveBeenCalledWith({ code: 'box-1', key: expect.stringMatching(/^package-/), action: 'approve', body: { expectedRevision: 3, reason: 'اندازه‌گیری بررسی شد' } }, expect.any(AbortSignal));
    expect(screen.queryByRole('button', { name: 'تأیید فیزیکی این نسخه' })).not.toBeInTheDocument();
  });
  it('preserves exact retry on an uncertain retire and blocks edits', async () => {
    vi.mocked(executePackageCommand).mockRejectedValueOnce(new ApiNetworkError('lost'));
    packagePage(); await open(); approveForm('خارج کردن این نسخه از چرخه');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت خروج از چرخه' })); await screen.findByText(/نتیجهٔ ثبت مشخص نیست/);
    expect(screen.getByLabelText(/دلیل عملیات/)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'بسته‌بندی جدید' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'بررسی دوباره همان درخواست' })); await screen.findByText(/دستور ثبت شد/);
    expect(vi.mocked(executePackageCommand).mock.calls[0][0]).toEqual(vi.mocked(executePackageCommand).mock.calls[1][0]);
  });
  it('requires a new review on authoritative version conflict instead of reusing stale command', async () => {
    vi.mocked(executePackageCommand).mockRejectedValueOnce(new ApiClientError({ code: 'STALE_VERSION', message: '', requestId: 'r1', statusCode: 409 }));
    packagePage(); await open(); approveForm(); fireEvent.click(screen.getByRole('button', { name: 'ثبت تأیید فیزیکی' }));
    await screen.findByText(/نسخه یا وضعیت تغییر کرده/); expect(screen.queryByRole('button', { name: 'ثبت تأیید فیزیکی' })).not.toBeInTheDocument();
    expect(readShippingPackage).toHaveBeenCalledTimes(2);
  });
  it('blocks approval and retirement of untracked historical records', async () => {
    vi.mocked(readShippingPackage).mockResolvedValue({ ...detail, evidenceTracked: false });
    packagePage(); await open(); expect(screen.getByText(/شواهد دستور ثبت‌شده ندارد/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تأیید فیزیکی این نسخه' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'خارج کردن این نسخه از چرخه' })).not.toBeInTheDocument();
  });
  it('loads the next server page and handles list and detail errors', async () => {
    vi.mocked(listShippingPackages).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [summary], nextAfterCode: 'box-1' }).mockResolvedValueOnce({ items: [{ ...summary, code: 'box-2' }], nextAfterCode: null });
    vi.mocked(readShippingPackage).mockRejectedValueOnce(new Error('offline'));
    packagePage(); await screen.findByText(/دریافت یا ثبت اطلاعات بسته‌بندی ناموفق/);
    fireEvent.click(screen.getByRole('button', { name: 'دریافت فهرست جدید' })); await screen.findByRole('button', { name: 'نمایش بیشتر' });
    fireEvent.click(screen.getByRole('button', { name: 'نمایش بیشتر' })); await screen.findByRole('button', { name: 'جزئیات box-2' });
    expect(listShippingPackages).toHaveBeenLastCalledWith('box-1', expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'جزئیات box-1' })); await screen.findByText(/دریافت یا ثبت اطلاعات بسته‌بندی ناموفق/);
  });
});
