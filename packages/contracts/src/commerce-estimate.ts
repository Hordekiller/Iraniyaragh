import type { ApiSuccess } from './api';
import type { DeliveryDestination } from './delivery-geography';
import type { CartPromotionView } from './promotions';
import type { Money } from './index';

export type CommerceEstimateInput = {
  basket: { lines: { variantId: string; quantity: number }[] } | { cart: true };
  destination?: DeliveryDestination;
};

export type QuantityPricePoint = {
  quantity: number;
  lineTotal: Money;
  unitPrice: Money | null;
  tierSaving: Money;
  tradeSaving: Money;
  trade: boolean;
};

export type CommerceEstimateLine = {
  variantId: string;
  quantity: number;
  publicUnitPrice: Money;
  current: QuantityPricePoint | null;
  tiers: QuantityPricePoint[];
};

export type ShippingEstimate =
  | { state: 'CHOOSE_DESTINATION' }
  | { state: 'UNAVAILABLE' }
  | { state: 'FREE'; methodTitle: string }
  | { state: 'PROGRESS'; methodTitle: string; remainingAmount: Money; remainingQuantity: number; progress: number };

export type CommerceEstimate = { lines: CommerceEstimateLine[]; shipping: ShippingEstimate | null; promotion: CartPromotionView };
export type CommerceEstimateResponse = ApiSuccess<CommerceEstimate>;
