import { describe, expect, it } from 'vitest';
import { canAdjustInventory, canReadInventory, canReadReceiptEvidence } from '../inventory-permissions';

describe('inventory Admin gates', () => {
  it('requires staff MFA and all three evidence permissions', () => {
    const principal = { userId: 'u', sessionId: 's', authenticationLevel: 'STAFF_MFA',
      permissions: ['reports.read', 'inventory.read', 'pricing.read'] };
    expect(canReadReceiptEvidence(null)).toBe(false);
    expect(canReadReceiptEvidence({ ...principal, authenticationLevel: 'CUSTOMER_OTP' })).toBe(false);
    for (const denied of principal.permissions) expect(canReadReceiptEvidence({ ...principal,
      permissions: principal.permissions.filter(key => key !== denied) })).toBe(false);
    expect(canReadReceiptEvidence(principal)).toBe(true);
  });
  it('keeps read and mutation permissions separate', () => {
    expect(canReadInventory(null)).toBe(false);
    expect(canAdjustInventory(null)).toBe(false);
    const principal = { userId: 'u1', sessionId: 's1', authenticationLevel: 'STAFF_MFA', permissions: ['inventory.read'] };
    expect(canReadInventory(principal)).toBe(true);
    expect(canAdjustInventory(principal)).toBe(false);
    expect(canAdjustInventory({ ...principal, permissions: ['inventory.adjust'] })).toBe(true);
    expect(canReadInventory({ ...principal, permissions: ['inventory.adjust'] })).toBe(false);
  });
});
