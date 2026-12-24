import type { ApiSuccess } from './api';

export type HighlightSlideInput = {
  id: string;
  mediaId: string;
  kind: 'IMAGE' | 'VIDEO';
  alt: string;
  caption: string | null;
  href: string | null;
  ctaLabel: string | null;
};
export type HighlightGroupInput = {
  id: string;
  title: string;
  coverMediaId: string;
  enabled: boolean;
  publishAt: string | null;
  unpublishAt: string | null;
  slides: HighlightSlideInput[];
};
export type HomepageHighlightsUpdate = { expectedVersion: number; groups: HighlightGroupInput[] };
export type HomepageHighlightsAdminConfig = { version: number; groups: HighlightGroupInput[] };
type PublicSlideBase = { id: string; alt: string; caption?: string; href?: string; ctaLabel?: string };
export type HighlightPublicSlide = PublicSlideBase &
  ({ kind: 'IMAGE'; url: string } | { kind: 'VIDEO'; url: string; posterUrl: string });
export type HighlightPublicGroup = { id: string; title: string; coverUrl: string; slides: HighlightPublicSlide[] };
export type HomepageHighlightsPublicResponse = ApiSuccess<{ highlights: HighlightPublicGroup[] }>;
export type HomepageHighlightsAdminResponse = ApiSuccess<{ config: HomepageHighlightsAdminConfig }>;

export type HighlightVideoAsset = { id:string; state:string; version:number; altText:string|null; failureCode:string|null; posterUrl:string|null; durationMs:number|null };
export type HighlightVideoAssetListResponse = ApiSuccess<{ enabled:boolean; items:HighlightVideoAsset[] }>;
