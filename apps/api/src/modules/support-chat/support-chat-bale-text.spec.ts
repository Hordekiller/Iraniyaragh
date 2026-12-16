import { afterEach, expect, it, vi } from 'vitest';
import { BALE_NOTICE, baleTextCutover, genericSupportNotice, productionSupportNotice, validBaleNotice } from './support-chat-bale-text';

afterEach(() => vi.unstubAllEnvs());

it('rejects customer text even when the retired forwarding flag is present', () => {
  vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_ENABLED', 'true');
  expect(validBaleNotice('پیام مشتری در پشتیبانی ایرانی یراق:\nبرای انتخاب لولا راهنمایی می‌خواهم.')).toBe(false);
});

it.each([
  'کد پیامکی من این است',
  'رمز کارت تستی',
  '۵۶۷۸-۱۲۳۴ تستی',
  'تماس ٠٩١٢ تست',
  'این نشانی برای آزمون است',
  'cvv2 12',
  'نشانی ساختگی https://example.invalid',
  'example@example.invalid',
])('falls back to generic and blocks egress for synthetic sensitive text: %s', synthetic => {
  vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_ENABLED', 'true');
  expect(validBaleNotice(synthetic)).toBe(false);
  expect(validBaleNotice(BALE_NOTICE + '\n' + synthetic)).toBe(false);
});

it('allows only a strictly formatted opaque reference on a generic notification', () => {
  const reference = '123e4567-e89b-42d3-a456-426614174000';
  const notice = genericSupportNotice(reference);
  expect(notice).toContain(reference);
  expect(validBaleNotice(notice)).toBe(true);
  expect(validBaleNotice(notice + ' customer data')).toBe(false);
  expect(genericSupportNotice('customer-123')).toBe(BALE_NOTICE);
});

it('only enables forwarding with explicit gates and canonical cutover', () => {
  const valid = { SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_CONTACT_REQUIRED: 'true',
    SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true', SUPPORT_CHAT_BALE_TEXT_FORWARDING: 'true',
    SUPPORT_CHAT_BALE_TEXT_DISCLOSURE_APPROVED: 'true', SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE: '2026-12-16T13:00:00.000Z' };
  expect(baleTextCutover(valid)?.toISOString()).toBe(valid.SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE);
  for (const key of Object.keys(valid)) expect(baleTextCutover({ ...valid, [key]: '' })).toBe(null);
  expect(baleTextCutover({ ...valid, SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE: '2026-02-31T13:00:00.000Z' })).toBe(null);
});

it('keeps only the fixed hashtag and strips control and markup from the optional text', () => {
  const ref = '123e4567-e89b-42d3-a456-426614174000';
  const notice = productionSupportNotice(ref, 'برای #آزمایش *لولا*؟\nمدل\u202E دوم.');
  expect(notice).toContain('#پشتیبانی');
  expect(notice).toContain('برای ＃آزمایش ＊لولا＊؟ مدل دوم．');
  expect(validBaleNotice(notice)).toBe(false);
  expect(validBaleNotice(notice, true)).toBe(true);
  for (const invalid of ['رمز آزمایشی', 'کد تایید آزمایشی', 'مقدار ۱۲-۳۴', 'https://example.invalid', 'x@y.invalid', 'x'.repeat(2001)]) {
    expect(productionSupportNotice(ref, invalid)).toBe(genericSupportNotice(ref));
  }
  expect(productionSupportNotice('bad-ref', 'good text')).toBe(BALE_NOTICE);
});

it('formats the verified contact under the fixed hashtag and before the customer text', () => {
  const ref = '123e4567-e89b-42d3-a456-426614174000';
  const contact = { name: 'کاربر آزمایشی', mobile: '09120000000' };
  const notice = productionSupportNotice(ref, 'راهنمای نصب', contact);
  expect(notice).toContain('#پشتیبانی');
  expect(notice).toContain('نام و نام خانوادگی: کاربر آزمایشی\nشمارهٔ تماس: 09120000000\n\nمتن پیام مشتری:\nراهنمای نصب');
  expect(validBaleNotice(notice)).toBe(false);
  expect(validBaleNotice(notice, true)).toBe(true);
  expect(validBaleNotice(notice.replace('09120000000', 'نامعتبر'), true)).toBe(false);
  expect(productionSupportNotice(ref, 'رمز آزمایشی', contact)).not.toContain('09120000000');
});
