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
  inviteCode: string | null;
  referralRegistered: boolean;
  recent: LoyaltyEntryView[];
};
