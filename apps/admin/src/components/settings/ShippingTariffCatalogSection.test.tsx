import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
function editor() {
  const section = screen.getByText('ثبت مستندات تعرفه غیرفعال').parentElement;
  if (!section) throw new Error('Tariff draft editor missing');
  return within(section);
}
const change = (label: string, value: string, scope: Pick<typeof screen, 'getByLabelText'> = screen) => fireEvent.change(scope.getByLabelText(label), { target: { value } });
// Resolve ordinary inputs through the browser's actual <label for> link.
// This preserves the label association without repeatedly scanning all
// controls in the large MUI draft form via getByLabelText.
function editorInput(label: string): HTMLInputElement {
  const node = editor().getByText(label, { selector: 'label', exact: true });
  const input = (node as HTMLLabelElement).control;
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing associated input: ${label}`);
  return input;
}
function editorChange(label: string, value: string) {
  fireEvent.change(editorInput(label), { target: { value } });
}
function editorInputAbsent(label: string) {
  expect(editor().queryByLabelText(label)).not.toBeInTheDocument();
}
function editorClick(label: string, index = 0) {
  // Native button and visible text still identify the real action. Avoid
  // repeatedly computing every accessible role/name in the full MUI form.
  fireEvent.click(editor().getAllByText(label, { selector: 'button', exact: true })[index]);
}
function select(label: string, option: string) {
  const field = editor().getByText(label, { selector: 'label', exact: true }).parentElement;
  if (!field) throw new Error(`Missing select field: ${label}`);
  fireEvent.mouseDown(within(field).getByRole('combobox', { name: label }));
  const menu = screen.getByRole('listbox');
  fireEvent.click(within(menu).getByRole('option', { name: option }));
}
function query() { change('کد روش برای فهرست تعرفه‌ها', 'post'); fireEvent.click(screen.getByRole('button', { name: 'دریافت فهرست' })); }
async function reference() {
  const fields = [
    ['کد روش حمل', 'post'], ['کد بسته‌بندی', 'box'], ['شناسه استان مبدأ', 'p1'], ['شناسه شهر مبدأ', 'c1'],
  ].map(([label, value]) => ({ input: screen.getByLabelText(label), value }));
  act(() => { for (const { input, value } of fields) fireEvent.change(input, { target: { value } }); });
  fireEvent.click(screen.getByRole('button', { name: 'دریافت مرجع معتبر از سرور' }));
  await screen.findByText('ثبت مستندات تعرفه غیرفعال');
}
function fill(volumetric = false) {
  const scope = editor();
  // Distinct top-level draft properties use functional React updates, so
  // populate them in a single act rather than rerendering this large form
  // for every independent field. Nested rows remain separate user events.
  const values = {
    'مرجع مستند تعرفه': 'source', 'علت ثبت': 'reason', 'شروع اعتبار': '2025-01-01T10:00', 'پایان اعتبار': '2027-01-01T10:00',
    'حداکثر طول (میلی‌متر)': '100', 'حداکثر عرض (میلی‌متر)': '50', 'حداکثر ارتفاع (میلی‌متر)': '40',
    'حداکثر وزن ناخالص (گرم)': '3000', 'حداقل وزن مبنای هزینه (گرم)': '100', 'حداکثر وزن مبنای هزینه (گرم)': '3000', 'سقف مبلغ مستند (ریال)': '10000',
    'گام گرد کردن رو به بالا (گرم)': '100',
  };
  const fields = Object.entries(values).map(([label, value]) => ({ input: editorInput(label), value }));
  act(() => { for (const { input, value } of fields) fireEvent.change(input, { target: { value } }); });
  for (const [label, value] of Object.entries({
    'کد منطقه 1': 'near', 'استان مقصد 1-1': 'p2', 'شهر مقصد 1-1': 'c2',
    'تا وزن پله 1-1 (گرم)': '3000', 'مبلغ پله 1-1 (ریال)': '500',
  })) editorChange(label, value);
  fireEvent.click(scope.getByLabelText('عادی'));
  select('مبنای وزن هزینه', volumetric ? 'بیشترین وزن واقعی و حجمی' : 'فقط وزن واقعی');
  select('فرمول منطقه 1', volumetric ? 'پایه + مبلغ پله' : 'مبلغ کامل هر پله');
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
    editorClick('مرور پیش‌نویس');
    expect(mocks.draft).not.toHaveBeenCalled();
    fill();
    editorClick('مرور پیش‌نویس');
    editorClick('بازگشت به ویرایش');
    editorClick('مرور پیش‌نویس');
    expect(screen.getByLabelText('شناسه شهر مبدأ')).toBeDisabled();
    editorClick('ثبت پیش‌نویس غیرفعال');
    expect(await screen.findByText('offline')).toBeInTheDocument();
    editorClick('تلاش مجدد همان ثبت');
    expect(await screen.findByText('پیش‌نویس غیرفعال ثبت شد؛ تأیید و استفاده در خرید انجام نشده است.')).toBeInTheDocument();
    expect(mocks.draft.mock.calls[0].slice(0, 2)).toEqual(mocks.draft.mock.calls[1].slice(0, 2));
    expect(mocks.draft.mock.calls[0][0]).toMatchObject({ expectedRevision: null, expectedPackageRevisionId: 'pkg1', expectedMethodPolicyRevision: 'policy-1', expectedGeographySnapshotSha256: 'a'.repeat(64), zones: [{ baseRateRial: null }] });
  });
  it('uses explicit base, volumetric basis and documented fee controls in the submitted draft', async () => {
    render(<ShippingTariffCatalogSection canManage />);
    await reference();
    fill(true);
    editorChange('ضریب حجمی (سانتی‌متر مکعب بر کیلوگرم)', '5000');
    editorChange('مبلغ پایه منطقه 1 (ریال)', '10');
    editorClick('افزودن هزینه مستند');
    editorChange('کد هزینه 1', 'PACKAGING');
    select('نوع هزینه 1', 'هزینه جداگانه مستند');
    editorChange('مبلغ هزینه 1 (ریال)', '50');
    editorChange('مرجع مستند هزینه 1', 'receipt');
    editorClick('مرور پیش‌نویس');
    editorClick('ثبت پیش‌نویس غیرفعال');
    await screen.findByText('پیش‌نویس غیرفعال ثبت شد؛ تأیید و استفاده در خرید انجام نشده است.');
    expect(mocks.draft.mock.calls[0][0]).toMatchObject({ volumetricDivisorCm3PerKg: 5000, charges: [{ amountRial: '50' }], zones: [{ baseRateRial: '10' }] });
  });
  it('edits bounded region and destination rows without implicitly submitting', async () => {
    render(<ShippingTariffCatalogSection canManage />);
    await reference();
    editorClick('افزودن منطقه');
    expect(editorInput('کد منطقه 2')).toBeInTheDocument();
    editorClick('حذف منطقه', 1);
    editorInputAbsent('کد منطقه 2');
    editorClick('افزودن مقصد');
    editorChange('استان مقصد 1-2', 'p3');
    editorChange('شهر مقصد 1-2', 'c3');
    expect(editorInput('شهر مقصد 1-2')).toHaveValue('c3');
    editorClick('حذف مقصد', 1);
    editorInputAbsent('شهر مقصد 1-2');
    expect(mocks.draft).not.toHaveBeenCalled();
  });
  it('edits bounded tier and charge rows and toggles classes without implicitly submitting', async () => {
    render(<ShippingTariffCatalogSection canManage />);
    await reference();
    editorClick('افزودن پله');
    editorChange('تا وزن پله 1-2 (گرم)', '1000');
    editorChange('مبلغ پله 1-2 (ریال)', '100');
    expect(editorInput('مبلغ پله 1-2 (ریال)')).toHaveValue('100');
    editorClick('حذف پله', 1);
    editorInputAbsent('مبلغ پله 1-2 (ریال)');
    editorClick('افزودن هزینه مستند');
    editorClick('افزودن هزینه مستند');
    expect(editorInput('کد هزینه 2')).toBeInTheDocument();
    editorClick('حذف هزینه', 1);
    editorInputAbsent('کد هزینه 2');
    fireEvent.click(editor().getByLabelText('عادی'));
    expect(editor().getByLabelText('عادی')).toBeChecked();
    fireEvent.click(editor().getByLabelText('عادی'));
    expect(editor().getByLabelText('عادی')).not.toBeChecked();
    expect(mocks.draft).not.toHaveBeenCalled();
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
    editorClick('مرور پیش‌نویس');
    editorClick('ثبت پیش‌نویس غیرفعال');
    expect(await screen.findByText('مرجع تغییر کرده است؛ پیش از ثبت، مرجع جدید و داده‌ها را دوباره بررسی کنید.')).toBeInTheDocument();
    expect(mocks.draft).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('ثبت مستندات تعرفه غیرفعال')).not.toBeInTheDocument();
  });
});
