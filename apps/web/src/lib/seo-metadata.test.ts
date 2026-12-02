import { describe, expect, it } from 'vitest'
import { productMetaDescription } from '@iranyaragh/seo-metadata'
import { plainDescription, metadataParagraph } from '../server/structured-data'

describe('Persian product metadata fallback', () => {
  it('keeps Unicode and ZWNJ and uses a complete verified sentence', () => {
    const text = plainDescription('<p>لولای آرام‌بند برای درب کابینت است.</p><script>قیمت خیالی</script>')
    const result = productMetaDescription({ name: 'لولا مدل ۱۲', descriptionText: text, brandName: 'برند معتبر' })
    expect(result).toContain('آرام‌بند')
    expect(result).toContain('برند معتبر')
    expect(result).toContain('ایرانی یراق')
    expect(result).not.toContain('خیالی')
  })

  it('omits an overlong sentence instead of cutting a word or making a claim', () => {
    const result = productMetaDescription({ name: 'لولا مدل ۱۲', descriptionText: 'توضیح بسیار طولانی '.repeat(20) })
    expect(result).toBe('لولا مدل ۱۲؛ مشخصات و قیمت در ایرانی یراق.')
  })

  it('does not join an HTML heading to a paragraph or repeat a Latin brand alias', () => {
    const text = metadataParagraph('<h2>حرکت روان کشو</h2><p>ریل سه‌تکه آسیا برای حرکت نرم کشو طراحی شده است.</p>')
    const result = productMetaDescription({ name: 'ریل ساچمه‌ای آسیا مدل A123', descriptionText: text, brandName: 'Asia' })
    expect(result).toContain('ریل سه‌تکه آسیا برای حرکت نرم کشو طراحی شده است')
    expect(result).not.toContain('حرکت روان کشو')
    expect(result).not.toContain('برند Asia')
    expect(result.match(/ایرانی یراق/gu)).toHaveLength(1)
  })

  it('keeps long model identifiers and meaningful ZWNJ without clipping', () => {
    const name = 'ریل ساچمه‌ای مدل A123-XYZ-987 با مشخصات ثبت‌شدهٔ طولانی'
    expect(productMetaDescription({ name, descriptionText: '' })).toContain(name)
  })

  it('keeps a verified Latin brand when the product name does not contain it', () => {
    expect(productMetaDescription({ name: 'لولا مدل ۱۲', brandName: 'Hettich' })).toContain('برند Hettich')
  })

  it('removes store identity from both sides of a title without backtracking', () => {
    expect(productMetaDescription({ name: 'ایرانی یراق | لولا مدل ۱۲ - ایرانی یراق', descriptionText: 'لولای کابینت برای نصب روی درب استفاده می‌شود!!!' })).toBe('لولا مدل ۱۲؛ لولای کابینت برای نصب روی درب استفاده می‌شود؛ مشخصات و قیمت در ایرانی یراق.')
  })
})
