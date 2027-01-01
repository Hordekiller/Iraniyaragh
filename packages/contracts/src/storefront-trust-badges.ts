/** Owner-attested external issuer. This is not independent issuer certification. */
export type StorefrontTrustBadgeInput = {
  id: string;
  issuerType: 'EXTERNAL_ISSUER';
  issuerDomain: string;
  verificationUrl: string;
  label: string;
  mediaId: string;
  enabled: boolean;
  expiresAt: string | null;
};
export type StorefrontTrustBadgeConfig = {
  version: number;
  approvedDomains: string[];
  badges: StorefrontTrustBadgeInput[];
  updatedAt: string | null;
};
export type StorefrontTrustBadgeUpdate = {
  expectedVersion: number;
  approvedDomains: string[];
  badges: StorefrontTrustBadgeInput[];
  domainsAttested?: true;
  publicationAttested?: true;
};
export type StorefrontTrustBadgePublic = {
  id: string;
  issuerDomain: string;
  verificationUrl: string;
  label: string;
  image: { url: string; width: number; height: number };
  expiresAt: string | null;
};
