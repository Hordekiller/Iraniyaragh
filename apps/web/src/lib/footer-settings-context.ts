import { createContext, useContext } from 'react'
import type { StorefrontFooterPublic } from '@iranyaragh/contracts'
import { defaultStorefrontFooter, defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs'
export const FooterSettingsContext = createContext<StorefrontFooterPublic>({ ...defaultStorefrontFooter(), identity: defaultStorefrontIdentity() })
export const useFooterSettings = () => useContext(FooterSettingsContext)
export const useStorefrontIdentity = () => useFooterSettings().identity ?? defaultStorefrontIdentity()
