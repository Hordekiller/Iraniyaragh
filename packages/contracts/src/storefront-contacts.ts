import type { ApiSuccess } from './api';
import type { StorefrontTrustBadgePublic } from './storefront-trust-badges';

export type ContactChannel = 'instagram' | 'whatsapp' | 'bale' | 'phone' | 'other';
export type StorefrontContactLink = { id: string; channel: ContactChannel; label: string; value: string };
// Only publish the public eNAMAD reference, never arbitrary href/image URLs.
export type StorefrontTrustSeal = { id: string; code: string };
export type StorefrontContactsPublic = { trustSeal?: StorefrontTrustSeal | null; trustBadges?: StorefrontTrustBadgePublic[]; links: StorefrontContactLink[]; supportChatAvailable?: true };
export type StorefrontPublicIdentity = { footerTagline: string; organizationDescription: string };
export type StorefrontIdentityAdmin = { identity: StorefrontPublicIdentity; version: number; updatedAt: string | null };
export type StorefrontIdentityUpdate = { expectedVersion: number; identity: StorefrontPublicIdentity | null };
export type StorefrontIdentityAdminResponse = ApiSuccess<{ config: StorefrontIdentityAdmin }>;
export type StorefrontContactsAdmin = StorefrontContactsPublic & { identity?: StorefrontPublicIdentity; version: number; updatedAt: string | null };
export type StorefrontContactsUpdate = { expectedVersion: number; links: StorefrontContactLink[]; trustSeal?: StorefrontTrustSeal | null; trustSealVerified?: true };
export type StorefrontContactsPublicResponse = ApiSuccess<StorefrontContactsPublic>;
export type StorefrontContactsAdminResponse = ApiSuccess<{ config: StorefrontContactsAdmin }>;
