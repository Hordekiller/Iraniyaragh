import type { ApiSuccess } from './api';

export type ContactChannel = 'instagram' | 'whatsapp' | 'bale' | 'phone' | 'other';
export type StorefrontContactLink = { id: string; channel: ContactChannel; label: string; value: string };
// Only publish the public eNAMAD reference, never arbitrary href/image URLs.
export type StorefrontTrustSeal = { id: string; code: string };
export type StorefrontContactsPublic = { trustSeal?: StorefrontTrustSeal | null; links: StorefrontContactLink[]; supportChatAvailable?: true };
export type StorefrontContactsAdmin = StorefrontContactsPublic & { version: number; updatedAt: string | null };
export type StorefrontContactsUpdate = { expectedVersion: number; links: StorefrontContactLink[]; trustSeal?: StorefrontTrustSeal | null; trustSealVerified?: true };
export type StorefrontContactsPublicResponse = ApiSuccess<StorefrontContactsPublic>;
export type StorefrontContactsAdminResponse = ApiSuccess<{ config: StorefrontContactsAdmin }>;
