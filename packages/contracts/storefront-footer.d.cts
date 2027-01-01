import type { StorefrontFooterPublic, FooterRoute, FooterGroup, FooterAppProvider } from './src/storefront-footer';
export const FOOTER_APP_PROVIDERS: readonly FooterAppProvider[];
export const FOOTER_GROUPS: readonly FooterGroup[];
export const FOOTER_ROUTES: readonly FooterRoute[];
export function defaultStorefrontFooter(): StorefrontFooterPublic;
export function normalizeStorefrontFooter(value: unknown): StorefrontFooterPublic | null;
export function normalizeFooterUrl(value: unknown, kind: 'directions' | FooterAppProvider): string | null;
