import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShippingTariffCatalogSection } from './ShippingTariffCatalogSection';
import { ApiClientError } from '@/lib/api/client';
import type { TariffReference } from '@/lib/settings/shipping-tariffs-api';

const mocks = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), reference: vi.fn(), draft: vi.fn() }));
vi.mock('@/lib/settings/shipping-tariffs-api', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/settings/shipping-tariffs-api')>(), shippingTariffsApi: mocks }));
const ref: TariffReference = {
  methodCode: 'post', shippingMethodId: 'm1', methodPolicyRevision: 'policy-1', methodActive: false, packageCode: 'box', packageRevisionId: 'pkg1',
  packageRevision: 1, packageStatus: 'DRAFT', packageLimits: { emptyWeightGrams: 50, maxGrossWeightGrams: 3000, outerLengthMm: 100, outerWidthMm: 50, outerHeightMm: 40, allowedClasses: ['STANDARD', 'RESTRICTED'] },
  geographyVersion: 1, geographySnapshotSha256: 'a'.repeat(64), originProvinceId: 'p1', originCityId: 'c1', expectedRevision: null,
  packageCostProvenance: 'UNAVAILABLE', approvalAvailable: false, quoteEligible: false,
};
const row = { id: 'tariff1', packageCode: 'box', originProvinceId: 'p1', originCityId: 'c1', revision: 1, status: 'APPROVED', quoteEligible: false,
  startsAt: '2025-01-01T10:00:00.000Z', endsAt: '2027-01-01T10:00:00.000Z', maxQuoteAmountRial: '10000', geographyVersion: 1 };
const detail = { ...row, sourceReference: 'private-source', recordedActorId: 'actor', recordedReason: 'private-reason', approvalReference: null,
  shippingMethodPolicyRevision: 'policy-1', packageRevisionId: 'pkg1', ratingBasis: 'ACTUAL_ONLY', volumetricDivisorCm3PerKg: null, billingIncrementGrams: 100,
  maxOuterLengthMm: 100, maxOuterWidthMm: 50, maxOuterHeightMm: 40, maxGrossWeightGrams: '3000',
  zones: [{ code: 'zone', formula: 'TIER_TOTAL', baseRateRial: null, destinations: [{ provinceId: 'p2', cityId: 'c2' }], tiers: [{ upperInclusiveGrams: '3000', rateRial: '500' }] }],
  charges: [{ key: 'INSURANCE', treatment: 'CARRIER_INCLUDED', amountRial: null, approvalReference: 'private-receipt' }] };
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function select(label: string, option: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}
function query() { change('کد روش برای فهرست تعرفه‌ها', 'post'); fireEvent.click(screen.getByRole('button', { name: 'دریافت فهرست' })); }
async function reference() {
  change('کد روش حمل', 'post'); change('کد بسته‌بندی', 'box'); change('شناسه استان مبدأ', 'p1'); change('شناسه شهر مبدأ', 'c1');
  fireEvent.click(screen.getByRole('button', { name: 'دریافت مرجع معتبر از سرور' }));
  await screen.findByText('ثبت مستندات تعرفه غیرفعال');
}
function fill() {
  for (const [label, value] of Object.entries({
    'مرجع مستند تعرفه': 'source', 'علت ثبت': 'reason', 'شروع اعتبار': '2025-01-01T10:00', 'پایان اعتبار': '2027-01-01T10:00',
    'حداکثر طول (میلی‌متر)': '100', 'حداکثر عرض (میلی‌متر)': '50', 'حداکثر ارتفاع (میلی‌متر)': '40',
    'حداکثر وزن ناخالص (گرم)': '3000', 'حداقل وزن مبنای هزینه (گرم)': '100', 'حداکثر وزن مبنای هزینه (گرم)': '3000', 'سقف مبلغ مستند (ریال)': '10000',
    'گام گرد کردن رو به بالا (گرم)': '100', 'کد منطقه 1': 'near', 'استان مقصد 1-1': 'p2', 'شهر مقصد 1-1': 'c2',
    'تا وزن پله 1-1 (گرم)': '3000', 'مبلغ پله 1-1 (ریال)': '500',
  })) change(label, value);
  fireEvent.click(screen.getByLabelText('عادی'));
  select('مبنای وزن هزینه', 'فقط وزن واقعی');
  select('فرمول منطقه 1', 'مبلغ کامل هر پله');
}
describe('inactive tariff settings section', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.list.mockResolvedValue({ items: [row], nextCursor: null });
    mocks.detail.mockResolvedValue(detail);
    mocks.reference.mockResolvedValue(ref);
    mocks.draft.mockResolvedValue({ status: 'DRAFT', quoteEligible: false });
  });
  it('read-only staff can see a bounded list, never private references or draft', async () => {
    render(<ShippingTariffCatalogSection canManage={false} />);
    query();
    expect(await screen.findByText('سابقه تأییدشده (غیرفعال در خرید) · غیرقابل استفاده در خرید')).toBeInTheDocument();
    expect(screen.queryByText('private-source')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /جزئیات خصوصی/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'دریافت مرجع معتبر از سرور' })).not.toBeInTheDocument();
    expect(mocks.detail).not.toHaveBeenCalled(); expect(mocks.draft).not.toHaveBeenCalled();
  });
  it('pages and reads private details only when explicitly selected, clears when changing family', async () => {
    const cursor = { afterPackageCode: 'box', afterOriginProvinceId: 'p1', afterOriginCityId: 'c1' };
    mocks.list.mockResolvedValueOnce({ items: [row], nextCursor: cursor }).mockResolvedValueOnce({ items: [], nextCursor: null });
    render(<ShippingTariffCatalogSection canManage />);
    query();
    fireEvent.click(await screen.findByRole('button', { name: 'خانواده‌های بعدی' }));
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith('post', cursor, expect.any(AbortSignal)));
    fireEvent.click(await screen.findByRole('button', { name: 'مشاهده جزئیات خصوصی نسخه 1' }));
    expect(await screen.findByText('مرجع مستند: private-source')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'بستن مستندات خصوصی' }));
    expect(screen.queryByText('مرجع مستند: private-source')).not.toBeInTheDocument();
    await reference();
    expect(mocks.reference).toHaveBeenCalledWith({ methodCode: 'post', packageCode: 'box', originProvinceId: 'p1', originCityId: 'c1' }, expect.any(AbortSignal));
    change('شناسه شهر مبدأ', 'other');
    expect(screen.queryByText('ثبت مستندات تعرفه غیرفعال')).not.toBeInTheDocument();
  });
  it('freezes explicit review and retries only same command after ambiguous failure', async () => {
    mocks.draft.mockRejectedValueOnce(new Error('offline'));
    render(<ShippingTariffCatalogSection canManage />);
    await reference();
    fireEvent.click(screen.getByRole('button', { name: 'مرور پیش‌نویس' }));
    expect(mocks.draft).not.toHaveBeenCalled();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'مرور پیش‌نویس' }));
    fireEvent.click(screen.getByRole('button', { name: 'بازگشت به ویرایش' }));
    fireEvent.click(screen.getByRole('button', { name: 'مرور پیش‌نویس' }));
    expect(screen.getByLabelText('شناسه شهر مبدأ')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت پیش‌نویس غیرفعال' }));
    expect(await screen.findByText('offline')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تلاش مجدد همان ثبت' }));
    expect(await screen.findByText('پیش‌نویس غیرفعال ثبت شد؛ تأیید و استفاده در خرید انجام نشده است.')).toBeInTheDocument();
    expect(mocks.draft.mock.calls[0].slice(0, 2)).toEqual(mocks.draft.mock.calls[1].slice(0, 2));
    expect(mocks.draft.mock.calls[0][0]).toMatchObject({ expectedRevision: null, expectedPackageRevisionId: 'pkg1', expectedMethodPolicyRevision: 'policy-1', expectedGeographySnapshotSha256: 'a'.repeat(64), zones: [{ baseRateRial: null }] });
  });
  it('uses explicit base, volumetric basis and documented fee controls with bounded row editing', async () => {
    render(<ShippingTariffCatalogSection canManage />);
    await reference();
    fill();
    select('مبنای وزن هزینه', 'بیشترین وزن واقعی و حجمی');
    change('ضریب حجمی (سانتی‌متر مکعب بر کیلوگرم)', '5000');
    select('فرمول منطقه 1', 'پایه + مبلغ پله');
    change('مبلغ پایه منطقه 1 (ریال)', '10');
    fireEvent.click(screen.getByRole('button', { name: 'افزودن منطقه' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'حذف منطقه' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'افزودن مقصد' }));
    change('استان مقصد 1-2', 'p3');
    change('شهر مقصد 1-2', 'c3');
    fireEvent.click(screen.getAllByRole('button', { name: 'حذف مقصد' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'افزودن پله' }));
    change('تا وزن پله 1-2 (گرم)', '1000');
    change('مبلغ پله 1-2 (ریال)', '100');
    fireEvent.click(screen.getAllByRole('button', { name: 'حذف پله' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'افزودن هزینه مستند' }));
    change('کد هزینه 1', 'PACKAGING');
    select('نوع هزینه 1', 'هزینه جداگانه مستند');
    change('مبلغ هزینه 1 (ریال)', '50');
    change('مرجع مستند هزینه 1', 'receipt');
    fireEvent.click(screen.getByRole('button', { name: 'افزودن هزینه مستند' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'حذف هزینه' })[1]);
    fireEvent.click(screen.getByLabelText('عادی'));
    fireEvent.click(screen.getByLabelText('عادی'));
    fireEvent.click(screen.getByRole('button', { name: 'مرور پیش‌نویس' }));
    fireEvent.click(screen.getByRole('button', { name: 'ثبت پیش‌نویس غیرفعال' }));
    await screen.findByText('پیش‌نویس غیرفعال ثبت شد؛ تأیید و استفاده در خرید انجام نشده است.');
    expect(mocks.draft.mock.calls[0][0]).toMatchObject({ volumetricDivisorCm3PerKg: 5000, charges: [{ amountRial: '50' }], zones: [{ baseRateRial: '10' }] });
  });
  it('rejects mismatched reference and suppresses late response across family or permission change', async () => {
    mocks.reference.mockResolvedValueOnce({ ...ref, originCityId: 'other' });
    const view = render(<ShippingTariffCatalogSection canManage />);
    change('کد روش حمل', 'post'); change('کد بسته‌بندی', 'box'); change('شناسه استان مبدأ', 'p1'); change('شناسه شهر مبدأ', 'c1');
    fireEvent.click(screen.getByRole('button', { name: 'دریافت مرجع معتبر از سرور' }));
    expect(await screen.findByText('مرجع پیش‌نویس معتبر نیست.')).toBeInTheDocument();
    let resolve!: (value: TariffReference) => void;
    mocks.reference.mockReturnValueOnce(new Promise(r => { resolve = r; }));
    fireEvent.click(screen.getByRole('button', { name: 'دریافت مرجع معتبر از سرور' }));
    change('شناسه شهر مبدأ', 'new');
    resolve(ref);
    await waitFor(() => expect(screen.queryByText('ثبت مستندات تعرفه غیرفعال')).not.toBeInTheDocument());
    view.rerender(<ShippingTariffCatalogSection canManage={false} />);
    expect(screen.queryByRole('button', { name: 'دریافت مرجع معتبر از سرور' })).not.toBeInTheDocument();
  });
  it('clears stale reference on definitive conflict without silent retry', async () => {
    mocks.draft.mockRejectedValueOnce(new ApiClientError({ code: 'TARIFF_DRAFT_CONFLICT', message: 'conflict', requestId: 'r', statusCode: 409 }));
    render(<ShippingTariffCatalogSection canManage />);
    await reference(); fill();
    fireEvent.click(screen.getByRole('button', { name: 'مرور پیش‌نویس' }));
    fireEvent.click(screen.getByRole('button', { name: 'ثبت پیش‌نویس غیرفعال' }));
    expect(await screen.findByText('مرجع تغییر کرده است؛ پیش از ثبت، مرجع جدید و داده‌ها را دوباره بررسی کنید.')).toBeInTheDocument();
    expect(mocks.draft).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('ثبت مستندات تعرفه غیرفعال')).not.toBeInTheDocument();
  });
});
