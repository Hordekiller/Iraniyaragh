import { createContext, useContext } from 'react'
import type { StorefrontFooterPublic } from '@iranyaragh/contracts'
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs'
export const FooterSettingsContext = createContext<StorefrontFooterPublic>(defaultStorefrontFooter())
export const useFooterSettings = () => useContext(FooterSettingsContext)
