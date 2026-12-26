import { createHash } from 'node:crypto';
import type { LoyaltyBlocker } from '@iranyaragh/contracts';
import { loyaltyRedemptionPolicy } from './loyalty-redemption-policy';

type Tier = { threshold: bigint; label: string };
type DisplayPolicy = { revision: string; tiers: Tier[] };

// Strict, owner-approved display semantics only. Neither checkout nor rewards
// depend on this view. A different basis, benefit or downgrade rule needs its own version.
function displayPolicy(env: NodeJS.ProcessEnv): DisplayPolicy | null {
  const raw = env.LOYALTY_DISPLAY_TIERS_JSON;
  if (env.LOYALTY_DISPLAY_TIERS_ENABLED !== 'true' || !raw || raw.length > 4096 ||
      createHash('sha256').update(raw).digest('hex') !== env.LOYALTY_DISPLAY_TIERS_APPROVED_SHA256) return null;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(data) || data.length !== 3 || data[0] !== 'display-only-current-available-points-v1') return null;
  const [, revision, rows] = data;
  if (typeof revision !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/u.test(revision) ||
      revision !== env.LOYALTY_DISPLAY_TIERS_APPROVED_REVISION || !Array.isArray(rows) || !rows.length || rows.length > 32) return null;
  const tiers: Tier[] = [];
  let previous = -1n;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2) return null;
    const [points, label] = row;
    if (typeof points !== 'string' || !/^(0|[1-9][0-9]{0,18})$/u.test(points) ||
        typeof label !== 'string' || !/^[\p{L}\p{N} \u200c-]{1,48}$/u.test(label) || !label.trim() ||
        label.trim() !== label || tiers.some(t => t.label === label)) return null;
    const threshold = BigInt(points);
    if (threshold <= previous || threshold > 9223372036854775807n) return null;
    previous = threshold;
    tiers.push({ threshold, label });
  }
  return { revision, tiers };
}

export function balanceTier(points: string, env = process.env) {
  const policy = displayPolicy(env);
  if (!policy) return null;
  const balance = BigInt(points);
  const match = policy.tiers.filter(t => t.threshold <= balance).at(-1);
  return match ? { label: match.label, revision: policy.revision } : null;
}

export function loyaltyBlockers(env = process.env): LoyaltyBlocker[] {
  const blockers: LoyaltyBlocker[] = ['CHECKOUT_ALLOCATION_REQUIRED', 'REFUND_POLICY_REQUIRED', 'EXPIRY_LOTS_REQUIRED'];
  if (!loyaltyRedemptionPolicy(env)) blockers.push(env.LOYALTY_REDEMPTION_ENABLED === 'true' ? 'REDEMPTION_TERMS_REQUIRED' : 'REDEMPTION_DISABLED');
  if (!displayPolicy(env)) blockers.push(env.LOYALTY_DISPLAY_TIERS_ENABLED === 'true' ? 'TIER_TERMS_REQUIRED' : 'TIERS_DISABLED');
  return blockers;
}
