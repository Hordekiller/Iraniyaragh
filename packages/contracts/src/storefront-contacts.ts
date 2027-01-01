import type { ApiSuccess } from './api';

export type ContactChannel = 'instagram' | 'whatsapp' | 'bale' | 'phone' | 'other';
export type StorefrontContactLink = { id: string; channel: ContactChannel; label: string; value: string };
// Only publish the public eNAMAD reference, never arbitrary href/image URLs.
export type StorefrontTrustSeal = { id: string; code: string };
export const DEFAULT_STOREFRONT_TRUST_SEAL: StorefrontTrustSeal = { id: '8119011', code: 'rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3' };
export function isStorefrontTrustSeal(value: unknown): value is StorefrontTrustSeal {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const seal = value as Partial<StorefrontTrustSeal>;
  return Object.keys(value).length === 2 && typeof seal.id === 'string' && /^[1-9][0-9]{0,11}$/.test(seal.id) &&
    typeof seal.code === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(seal.code);
}
export type StorefrontContactsPublic = { trustSeal?: StorefrontTrustSeal | null; links: StorefrontContactLink[]; supportChatAvailable?: true };
export type StorefrontContactsAdmin = StorefrontContactsPublic & { version: number; updatedAt: string | null };
export type StorefrontContactsUpdate = { expectedVersion: number; links: StorefrontContactLink[]; trustSeal?: StorefrontTrustSeal | null; trustSealVerified?: true };
export type StorefrontContactsPublicResponse = ApiSuccess<StorefrontContactsPublic>;
export type StorefrontContactsAdminResponse = ApiSuccess<{ config: StorefrontContactsAdmin }>;
