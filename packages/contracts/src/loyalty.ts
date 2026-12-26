export type LoyaltyPolicyView = {
  version: number;
  purchaseUnitIrr: string | null;
  referralBonus: number | null;
  referralFloorIrr: string | null;
};

export type UpdateLoyaltyPolicy = Omit<LoyaltyPolicyView, 'version'> & { expectedVersion: number };

export type LoyaltyEntryView = {
  id: string;
  kind: 'PURCHASE' | 'PURCHASE_REVERSAL' | 'REFERRAL' | 'REFERRAL_REVERSAL';
  points: string;
  createdAt: string;
};

export type LoyaltyAccountView = {
  rules: Omit<LoyaltyPolicyView, 'version'>;
  balance: string;
  displayTier?: { label: string; revision: string } | null;
  inviteCode: string | null;
  referralRegistered: boolean;
  recent: LoyaltyEntryView[];
};

export const LOYALTY_BLOCKERS = ['CHECKOUT_ALLOCATION_REQUIRED', 'REFUND_POLICY_REQUIRED', 'EXPIRY_LOTS_REQUIRED',
  'REDEMPTION_TERMS_REQUIRED', 'REDEMPTION_DISABLED', 'TIER_TERMS_REQUIRED', 'TIERS_DISABLED'] as const;
export type LoyaltyBlocker = typeof LOYALTY_BLOCKERS[number];
