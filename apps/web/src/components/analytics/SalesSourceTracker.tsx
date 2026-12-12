'use client'

import { useEffect } from 'react'
import { keepSalesSource } from '../../lib/sales-source'
import { CONSENT_EVENT } from './analytics-policy'

export function SalesSourceTracker() {
  useEffect(() => {
    keepSalesSource()
    window.addEventListener(CONSENT_EVENT, keepSalesSource)
    window.addEventListener('storage', keepSalesSource)
    return () => {
      window.removeEventListener(CONSENT_EVENT, keepSalesSource)
      window.removeEventListener('storage', keepSalesSource)
    }
  }, [])
  return null
}
