'use client'

import { useState } from 'react'
import { SmartSearch } from './SmartSearch'

/** Homepage-only visible input. The existing header search/modal stay unchanged. */
export function HomeMobileSearch() {
  const [value, setValue] = useState('')
  return <div className="relative z-20 mx-auto max-w-[1280px] px-4 pt-4 lg:hidden" data-home-mobile-search="">
    <SmartSearch inputId="site-search-home-mobile" value={value} onChange={setValue} label="جستجوی کالا در صفحهٔ اصلی" large />
  </div>
}
