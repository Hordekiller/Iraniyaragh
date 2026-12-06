import { describe, expect, it } from 'vitest';
import { cleanText, publicAuthorName, validateDisplayName, validateNote, validateOfflineReference, validateReply, validateReviewInput } from './reviews.validation';
import { MODERATION, summarize } from './reviews.service';

const ok = { rating: 4, title: 'کیفیت عالی', body: 'درب بسیار محکم و تمیز نصب شد، راضی هستم.' };

describe('review validation', () => {
  it('accepts a normal review and normalises whitespace', () => {
    expect(validateReviewInput({ ...ok, body: '  درب بسیار   محکم است \n\n\n\n و تمیز  ' })).toEqual({ rating: 4, title: 'کیفیت عالی', body: 'درب بسیار محکم است\n\nو تمیز' });
  });
  it.each([1, 1.5, 2.3, 3.9, 4, 4.5, 4.8, 4.9, 5])("accepts rating %s", rating => { expect(validateReviewInput({ ...ok, rating }).rating).toBe(rating); });
  it.each([0, -1, 5.1, 6, 4.55, 0.00000001, NaN, Infinity, null])('rejects rating %s', rating => { expect(() => validateReviewInput({ ...ok, rating: rating as number })).toThrow(); });
  it('rejects too-short and too-long bodies', () => {
    expect(() => validateReviewInput({ ...ok, body: 'خوب' })).toThrow();
    expect(() => validateReviewInput({ ...ok, body: 'ا'.repeat(2001) })).toThrow();
  });
  it('rejects links, e-mail, phone numbers (Latin and Persian digits) and markup', () => {
    for (const body of ['برای خرید به www.shop.ir مراجعه کنید', 'ایمیل من a@b.com است عالی', 'تماس بگیرید ۰۹۱۲۳۴۵۶۷۸۹ لطفا', 'call 09123456789 now please', 'متن <b>درشت</b> است و طولانی', 'کانال t.me/abc بسیار خوب بود']) {
      expect(() => validateReviewInput({ ...ok, body })).toThrow();
    }
  });
  it('treats an empty title as none and strips invisible characters', () => {
    expect(validateReviewInput({ ...ok, title: '   ' }).title).toBeNull();
    expect(cleanText('a‮b​c')).toBe('abc');
  });
  it('keeps staff-entered wording and rejects concealed contact details and unsafe characters', () => {
    const original = { rating: 4.8, title: '  نصب ساده  ', body: ' بسته‌بندی مناسب بود.\n\n نصب آسان بود. ' };
    expect(validateReviewInput(original, true)).toEqual(original);
    expect(validateReviewInput({ ...original, title: ' ' }, true).title).toBeNull();
    for (const value of [String.fromCodePoint(0x202e), String.fromCodePoint(0x2066), String.fromCodePoint(1)]) {
      expect(() => validateReviewInput({ ...original, title: `عنوان ${value}` }, true)).toThrow();
      expect(() => validateDisplayName(`نام ${value}`)).toThrow();
    }
    expect(() => validateReviewInput({ ...original, body: `${' '.repeat(2000)}${original.body}` }, true)).toThrow();
    expect(() => validateReviewInput({ ...original, title: 'تلگرام', body: 'شماره برای تماس ۰۹۱۲۳۴۵۶۷۸۹' }, true)).toThrow();
    expect(validateDisplayName('  علی‌رضا  ')).toBe('  علی‌رضا  ');
    for (const value of ['', 'نام\nخانوادگی', '<name>', '۰۹۱۲۳۴۵۶۷۸۹', 'x'.repeat(100), null as unknown as string]) {
      expect(() => validateDisplayName(value)).toThrow();
    }
  });

  it('accepts a bounded internal proof reference but no empty, multiline or marked-up values', () => {
    expect(validateOfflineReference(null)).toBeNull();
    expect(validateOfflineReference('  به فاکتور آزمایشی مراجعه شود  ')).toBe('به فاکتور آزمایشی مراجعه شود');
    for (const value of [' ', 'خط اول\nخط دوم', '<b>مدرک</b>', 'x'.repeat(201)]) {
      expect(() => validateOfflineReference(value)).toThrow();
    }
  });

  it('requires a reason for reject/hide notes and bounds the reply', () => {
    expect(() => validateNote('', true)).toThrow();
    expect(validateNote('', false)).toBeNull();
    expect(validateReply('   ')).toBeNull();
    expect(() => validateReply('x'.repeat(1001))).toThrow();
    expect(() => validateReply('شماره تماس مشتری ۰۹۱۲۳۴۵۶۷۸۹')).toThrow();
  });
  it('never exposes more than first name and last initial', () => {
    expect(publicAuthorName('احمد', 'رضایی')).toBe('احمد ر.');
    expect(publicAuthorName(null, null)).toBe('خریدار فروشگاه');
    expect(publicAuthorName('۰۹۱۲۳۴۵۶۷۸۹', null)).toBe('خریدار فروشگاه');
    expect(publicAuthorName(null, 'رضایی')).toBe('ر.');
    expect(publicAuthorName('احمد', 'www.example.com')).toBe('احمد');
  });
});

describe('review aggregates and moderation graph', () => {
  it('summarises distribution and rounds the average to one decimal', () => {
    expect(summarize([])).toEqual({ count: 0, average: null, counts: [0, 0, 0, 0, 0] });
    expect(summarize([[5, 2], [4, 1]])).toEqual({ count: 3, average: 4.7, counts: [0, 0, 0, 1, 2] });
  });
  it('only approves non-live reviews, rejects pending ones and hides live ones', () => {
    expect(MODERATION.approve.from).not.toContain('APPROVED');
    expect(MODERATION.reject.from).toEqual(['DRAFT', 'PENDING']);
    expect(MODERATION.hide.from).toEqual(['APPROVED']);
  });
});
