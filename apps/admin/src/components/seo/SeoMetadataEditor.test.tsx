import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { emptySeoDraft, SeoMetadataEditor, seoDraft } from './SeoMetadataEditor';

describe('SEO metadata editor', () => {
  it('previews automatic metadata and allows an explicit reset of manual title and description', () => {
    const onChange = vi.fn();
    const value = { ...emptySeoDraft(), seoTitle: 'عنوان دستی', seoDescription: 'توضیح دستی' };
    render(<SeoMetadataEditor value={value} onChange={onChange} automaticTitle="عنوان خودکار" automaticDescription="توضیح خودکار" path="/products/hinge" />);
    expect(screen.getByLabelText('پیش‌نمایش تقریبی نتیجهٔ جستجو')).toHaveTextContent('عنوان دستی');
    fireEvent.click(screen.getByRole('button', { name: 'بازگشت عنوان و توضیح به حالت خودکار' }));
    expect(onChange).toHaveBeenCalledWith({ ...value, seoTitle: null, seoDescription: null });
    expect(seoDraft({ seoTitle: 'عنوان', seoDescription: undefined })).toEqual({ ...emptySeoDraft(), seoTitle: 'عنوان' });
  });

  it('updates each social and editorial field independently without changing unrelated values', () => {
    const onChange = vi.fn();
    const value = emptySeoDraft();
    render(<SeoMetadataEditor value={value} onChange={onChange} automaticTitle="عنوان خودکار" automaticDescription="توضیح خودکار" path="/contact" />);
    for (const [label, field] of [
      ['عنوان SEO', 'seoTitle'], ['توضیح متا', 'seoDescription'],
      ['عبارت تمرکز تحریری (فقط برای بررسی داخلی)', 'seoFocusKeyword'],
      ['عنوان اشتراک‌گذاری', 'seoOgTitle'], ['توضیح اشتراک‌گذاری', 'seoOgDescription'],
    ] as const) {
      fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: 'متن نمونه' } });
      expect(onChange).toHaveBeenLastCalledWith({ ...value, [field]: 'متن نمونه' });
    }
  });
});
