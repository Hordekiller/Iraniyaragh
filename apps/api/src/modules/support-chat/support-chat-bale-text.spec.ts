import { afterEach, expect, it, vi } from 'vitest';
import { BALE_NOTICE, genericSupportNotice, validBaleNotice } from './support-chat-bale-text';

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
