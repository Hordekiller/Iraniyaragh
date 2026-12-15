import type { ApiSuccess } from './api';

export type CustomerProjectItem = {
  variantId: string;
  quantity: number;
  sku: string;
  title: string;
  productSlug: string | null;
};

export type CustomerProject = {
  id: string;
  title: string;
  version: number;
  updatedAt: string;
  items: CustomerProjectItem[];
};

export type CustomerProjectsResponse = ApiSuccess<{ projects: CustomerProject[] }>;
export type CustomerProjectResponse = ApiSuccess<{ project: CustomerProject }>;
export type SaveCustomerProject = { title: string; cartVersion: number };
export type CreateCustomerProject = { title: string; items: Array<Pick<CustomerProjectItem, 'variantId' | 'quantity'>> };
export type DuplicateCustomerProject = { title: string; expectedVersion: number };
export type UpdateCustomerProject = { title: string; expectedVersion: number; items: Array<Pick<CustomerProjectItem, 'variantId' | 'quantity'>> };
