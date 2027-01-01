import type { StorefrontFooterPublic, FooterRoute, FooterGroup } from './src/storefront-footer';
export const FOOTER_GROUPS: readonly FooterGroup[];
export const FOOTER_ROUTES: readonly FooterRoute[];
export function defaultStorefrontFooter(): StorefrontFooterPublic;
export function normalizeStorefrontFooter(value: unknown): StorefrontFooterPublic | null;
export function normalizeFooterUrl(value: unknown, kind: 'directions' | 'androidApp'): string | null;
