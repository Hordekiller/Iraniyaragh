import type { AuthUser } from '@/lib/auth/AuthProvider';

export function canReadInventory(user: AuthUser | null): boolean {
  return Boolean(user?.permissions.includes('inventory.read'));
}

export function canAdjustInventory(user: AuthUser | null): boolean {
  return Boolean(user?.permissions.includes('inventory.adjust'));
}

export function canTransferInventory(user: AuthUser | null): boolean {
  return Boolean(user?.permissions.includes('inventory.transfer'));
}

export function canApproveInventory(user: AuthUser | null): boolean {
  return Boolean(user?.permissions.includes('inventory.approve'));
}

export function canReadReceiptEvidence(user: AuthUser | null): boolean {
  return Boolean(user?.authenticationLevel === 'STAFF_MFA' && ['reports.read', 'inventory.read', 'pricing.read'].every(permission => user.permissions.includes(permission)));
}
