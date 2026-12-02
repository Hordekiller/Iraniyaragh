import { describe, expect, it } from 'vitest'
import { productMetaDescription } from './seo-metadata'
import { plainDescription } from '../server/structured-data'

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
})
