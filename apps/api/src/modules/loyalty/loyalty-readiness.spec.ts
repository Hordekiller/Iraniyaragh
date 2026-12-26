import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { balanceTier, loyaltyBlockers } from './loyalty-readiness';
const authorize = (raw: string) => ({
  LOYALTY_DISPLAY_TIERS_ENABLED: 'true', LOYALTY_DISPLAY_TIERS_APPROVED_REVISION: 'fixture',
  LOYALTY_DISPLAY_TIERS_JSON: raw, LOYALTY_DISPLAY_TIERS_APPROVED_SHA256: createHash('sha256').update(raw).digest('hex'),
});
const policy = (rows: unknown) => authorize(JSON.stringify(['display-only-current-available-points-v1', 'fixture', rows]));
const env = policy([['1', 'الف'], ['9007199254740993', 'ب']]);

it('shows only an approved display tier, recomputing at exact thresholds after debits and reversals', () => {
  expect(balanceTier('9007199254740993', env)).toEqual({ revision: 'fixture', label: 'ب' });
  expect(balanceTier('9007199254740992', env)?.label).toBe('الف');
  expect(balanceTier('-1', env)).toBeNull();
  expect(loyaltyBlockers(env)).toEqual(['REFUND_POLICY_REQUIRED','EXPIRY_LOTS_REQUIRED','REDEMPTION_DISABLED']);
  expect(loyaltyBlockers({})).toContain('TIERS_DISABLED');
  expect(loyaltyBlockers({ LOYALTY_PERCENT_REDEMPTION_ENABLED: 'true' })).toContain('REDEMPTION_TERMS_REQUIRED');
  expect(loyaltyBlockers({ LOYALTY_PERCENT_REDEMPTION_ENABLED: 'true', PAYMENT_PROVIDER_MODE: 'live' })).not.toContain('REDEMPTION_DISABLED');
  expect(balanceTier('500', {})).toBeNull();
});
it('rejects missing approvals, untrusted labels, unsupported semantics and ambiguous thresholds', () => {
  for (const config of [authorize('{'), authorize('null'), authorize('[]'), authorize('["other","fixture",[]]'),
    { ...env, LOYALTY_DISPLAY_TIERS_APPROVED_REVISION: 'changed' }, { ...env, LOYALTY_DISPLAY_TIERS_JSON: '[]' },
    ...[null, [], Array(33).fill([]), [1], [[]], [[1,'test']], [['01','test']], [['0',null]], [['0','<tag>']],
      [['0',' ']], [['0',' test']], [['1','x'],['2','x']], [['3','a'],['2','b']], [['9223372036854775808','a']]].map(policy)]) {
    expect(loyaltyBlockers(config)).toContain('TIER_TERMS_REQUIRED');
    expect(balanceTier('10', config)).toBeNull();
  }
});

it('returns staff readiness alongside the current earning policy without exposing raw configuration', async () => {
  const { LoyaltyAdminController } = await import('./loyalty.controller');
  const controller = new LoyaltyAdminController({ policy: async () => ({ version: 0 }) } as never);
  expect((await controller.policy()).data).toEqual({ policy: { version: 0 }, blockers: loyaltyBlockers() });
});
