import type { LoyaltyBlocker } from '@iranyaragh/contracts';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';

const LOYALTY_BLOCKERS = ['CHECKOUT_ALLOCATION_REQUIRED', 'REFUND_POLICY_REQUIRED', 'EXPIRY_LOTS_REQUIRED',
  'REDEMPTION_TERMS_REQUIRED', 'REDEMPTION_DISABLED', 'TIER_TERMS_REQUIRED', 'TIERS_DISABLED'] as const satisfies readonly LoyaltyBlocker[];

const money = { type: 'string', pattern: '^[1-9][0-9]{0,18}$', nullable: true } as const;
const rules = {
  purchaseUnitIrr: money,
  referralBonus: { type: 'integer', minimum: 1, nullable: true },
  referralFloorIrr: money,
} satisfies Record<string, SchemaObject>;

const object = (properties: Record<string, SchemaObject>): SchemaObject => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});
const success = (properties: Record<string, SchemaObject>): SchemaObject => object({ data: object(properties) });
const code: SchemaObject = { type: 'string', pattern: '^[a-f0-9]{32}$' };

export const loyaltyOpenApi = {
  readiness: success({ policy: object({ version: { type: 'integer', minimum: 0 }, ...rules }), blockers: { type: 'array', items: { type: 'string', enum: [...LOYALTY_BLOCKERS] } } }),
  policy: success({ policy: object({ version: { type: 'integer', minimum: 0 }, ...rules }) }),
  update: object({ expectedVersion: { type: 'integer', minimum: 0 }, ...rules }),
  account: success({
    displayTier: { ...object({ label: { type: 'string' }, revision: { type: 'string' } }), nullable: true },
    rules: object(rules), balance: { type: 'string', pattern: '^-?[0-9]+$' }, inviteCode: { ...code, nullable: true },
    referralRegistered: { type: 'boolean' },
    recent: { type: 'array', items: object({
      id: { type: 'string' }, kind: { type: 'string', enum: ['PURCHASE', 'PURCHASE_REVERSAL', 'REFERRAL', 'REFERRAL_REVERSAL'] },
      points: { type: 'string', pattern: '^-?[0-9]+$' }, createdAt: { type: 'string', format: 'date-time' },
    }) },
  }),
  invite: success({ code }),
  attach: success({ registered: { type: 'boolean' } }),
};
