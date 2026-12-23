import type { ShippingPackageCommandResponse, ShippingPackageDraftInput, ShippingPackageResponse, ShippingPackageStatusInput, ShippingPackagesResponse } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

const path = '/settings/admin/shipping-packages';
export const PACKAGE_READ = 'shipping.packages.read';
export const PACKAGE_MANAGE = 'shipping.packages.manage';
export const PACKAGE_APPROVE = 'shipping.packages.approve';

export type PackageCommand = { code: string; key: string } & (
  { action: 'draft'; body: ShippingPackageDraftInput } |
  { action: 'approve' | 'retire'; body: ShippingPackageStatusInput }
);
export async function listShippingPackages(afterCode: string | null, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: '25' });
  if (afterCode !== null) query.set('afterCode', afterCode);
  return (await apiFetch<ShippingPackagesResponse['data']>(`${path}?${query}`, { token: getAccessToken(), signal })).data;
}
export async function readShippingPackage(code: string, signal?: AbortSignal) {
  return (await apiFetch<ShippingPackageResponse['data']>(`${path}/${encodeURIComponent(code)}`, { token: getAccessToken(), signal })).data.package;
}
export async function executePackageCommand(command: PackageCommand, signal?: AbortSignal) {
  return (await apiFetch<ShippingPackageCommandResponse['data']>(`${path}/${encodeURIComponent(command.code)}/${command.action}`, {
    method: command.action === 'draft' ? 'PUT' : 'POST', token: getAccessToken(), headers: { 'Idempotency-Key': command.key }, body: command.body, signal,
  })).data.package;
}
