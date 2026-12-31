import type { ApiSuccess } from './api';

export type HomepageCollectionSort = 'NEWEST' | 'BESTSELLING';
export type HomepageCollectionSection = { categoryId: string; sortBy: HomepageCollectionSort };
export type HomepageBenefitId = 'consultation' | 'local-online' | 'project';
export type HomepageBenefit = {
  id: HomepageBenefitId;
  title: string;
  subtitle: string;
  href: '/help' | '/about' | '/contact';
  enabled: boolean;
};
export type HomepageCollectionsConfig = {
  version: number;
  sections: HomepageCollectionSection[];
  benefits?: HomepageBenefit[];
  updatedAt: string | null;
};
export type HomepageCollectionsUpdate = {
  expectedVersion: number;
  sections: HomepageCollectionSection[];
  benefits?: HomepageBenefit[];
};
export type HomepageCollectionsResponse = ApiSuccess<{ config: HomepageCollectionsConfig }>;
