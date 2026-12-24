import { describe, expect, it } from 'vitest';
import { buildPackageDraft, emptyPackageDraft, validPackageText, type PackageDraftFields } from './shipping-package-input';
const now = Date.parse('2026-12-22T20:00:00Z');
function fixture(): PackageDraftFields {
  return { ...emptyPackageDraft('box-1','کارتن'), reason: 'اندازه واقعی', measuredAt: '2026-01-01T10:00', measures: { emptyWeightGrams: '۵۰', maxGrossWeightGrams: '۱۰۰۰', innerLengthMm: '100', innerWidthMm: '100', innerHeightMm: '100', outerLengthMm: '110', outerWidthMm: '110', outerHeightMm: '110' }, classes: ['STANDARD'] };
}
describe('package draft input', () => {
  it('requires explicit evidence and preserves unknown independently of stale local cost input', () => {
    expect(buildPackageDraft({ ...fixture(), cost: '0', evidence: 'old-reference' }, 4, now)).toMatchObject({ expectedRevision: 4, emptyWeightGrams: 50, costRial: null, costEvidenceReference: null });
    expect(buildPackageDraft({ ...fixture(), costKnown: true, cost: '۰', evidence: 'invoice/1' }, null, now)).toMatchObject({ costRial: '0', costEvidenceReference: 'invoice/1' });
    expect(buildPackageDraft({ ...fixture(), costKnown: true, cost: '9223372036854775808', evidence: 'invoice/1' }, null, now)).toMatch(/هزینهٔ معتبر/);
    expect(buildPackageDraft({ ...fixture(), costKnown: true, cost: '10', evidence: 'نامعتبر' }, null, now)).toMatch(/هزینهٔ معتبر/);
  });
  it('rejects invalid quantities, impossible outer dimensions, and insufficient gross weight', () => {
    for (const invalid of ['0', '-1', '1.2', '2147483648']) expect(buildPackageDraft({ ...fixture(), measures: { ...fixture().measures, innerLengthMm: invalid } }, null, now)).toMatch(/مقدار صحیح و مثبت/);
    expect(buildPackageDraft({ ...fixture(), measures: { ...fixture().measures, outerLengthMm: '99' } }, null, now)).toMatch(/ابعاد خارجی/);
    expect(buildPackageDraft({ ...fixture(), measures: { ...fixture().measures, maxGrossWeightGrams: '50' } }, null, now)).toMatch(/وزن ناخالص/);
  });
  it('refuses unknown or normalized-invalid timestamps and future dates', () => {
    for (const measuredAt of ['', '2026-02-31T12:00', '2027-01-01T00:00']) expect(buildPackageDraft({ ...fixture(), measuredAt }, null, now)).toMatch(/تاریخ و زمان واقعی/);
  });
  it('requires selected classes and explicit fragile protection', () => {
    expect(buildPackageDraft({ ...fixture(), classes: [] }, null, now)).toMatch(/کلاس‌های حمل/);
    expect(buildPackageDraft({ ...fixture(), classes: ['FRAGILE'] }, null, now)).toMatch(/حفاظت مناسب/);
    expect(buildPackageDraft({ ...fixture(), classes: ['FRAGILE', 'STANDARD'], protectsFragile: true }, null, now)).toMatchObject({ allowedClasses: ['STANDARD', 'FRAGILE'], protectsFragile: true });
  });
  it('rejects invalid identifiers and free text', () => {
    expect(buildPackageDraft({ ...fixture(), code: 'BOX' }, null, now)).toMatch(/کد لاتین/);
    expect(buildPackageDraft({ ...fixture(), reason: '' }, null, now)).toMatch(/دلیل معتبر/);
    expect(validPackageText('<tag>', 500)).toBe(false); expect(validPackageText('a'.repeat(501), 500)).toBe(false);
  });
});
