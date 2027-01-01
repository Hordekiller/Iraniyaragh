import { describe, expect, it } from 'vitest'
import { HELP_TOPICS } from './help-content'
import { searchHelp } from './help-search'

describe('Persian help search', () => {
  it('keeps the full reading order for a blank query and ranks direct matches first', () => {
    expect(searchHelp('  ')).toEqual(HELP_TOPICS)
    expect(searchHelp('كد تخفيف')[0]?.slug).toBe('loyalty-discounts')
    expect(searchHelp('خريد سريع')[0]?.slug).toBe('trade')
    expect(searchHelp('علاقه مندي ها')[0]?.slug).toBe('compare-wishlist')
  })

  it('includes FAQ, instructions and notes, normalizing digits and spaces', () => {
    expect(searchHelp('پيش فاکتور PDF').map(topic => topic.slug)).toContain('checkout')
    expect(searchHelp('نشست شما به پایان رسیده').map(topic => topic.slug)).toContain('troubleshooting')
    expect(searchHelp('640 کیلوبایت')[0]?.slug).toBe('returns-support')
    expect(searchHelp('٦٤٠ كيلوبايت')[0]?.slug).toBe('returns-support')
    expect(searchHelp('قرینه لولا')[0]?.slug).toBe('custom-doors')
    expect(searchHelp('واژهناشناخته')).toEqual([])
  })
})

it('shares edited summaries and body with search while rejecting unknown fields', async () => {
  const { editorialHelpTopics, readHelpEditorial, HELP_TOPICS } = await import('./help-content')
  expect(editorialHelpTopics({})).toEqual(HELP_TOPICS)
  const data = readHelpEditorial({ 'help-find-products': 'جستجوی تازه', 'help-compare-wishlist-body': 'ذخیره آزمایشی', draft: 'خصوصی', 'help-compare-wishlist': '<script>' })
  expect(data).toEqual({ 'help-find-products': 'جستجوی تازه', 'help-compare-wishlist-body': 'ذخیره آزمایشی' })
  const topics = editorialHelpTopics(data)
  expect(searchHelp('جستجوی تازه', topics)[0]?.slug).toBe('find-products')
  expect(searchHelp('ذخیره آزمایشی', topics)[0]?.slug).toBe('compare-wishlist')
})
