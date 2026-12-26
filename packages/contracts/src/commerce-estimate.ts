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

export type TradeQuickOrderInput = { lines: { sku: string; quantity: number }[] };
export type TradeQuickOrderCommit = TradeQuickOrderInput & { previewKey: string };
export type TradeQuickOrderPreview = {
  lines: {
    sku: string;
    quantity: number;
    status: 'READY' | 'SKU_UNAVAILABLE' | 'INSUFFICIENT_STOCK' | 'CART_QUANTITY_LIMIT';
    available: number | null;
    unitPrice: Money | null;
    projectedLineTotal: Money | null;
  }[];
  previewKey: string | null;
  itemSubtotal: Money | null;
  cartPayable: Money | null;
};
export type TradeQuickOrderPreviewResponse = ApiSuccess<TradeQuickOrderPreview>;

/** An approved offer is only a candidate; authenticate and review current cart pricing before adding it. */
export type PublicBundleReference = { promotionId: string; expectedVersion: number };
export type PublicBundleCommit = PublicBundleReference & { previewKey: string };
export type PublicBundleOffer = {
  promotionId: string;
  promotionVersion: number;
  name: string;
  components: { variantId: string; sku: string; title: string; quantity: number }[];
};
export type PublicBundleOffersResponse = ApiSuccess<{ items: PublicBundleOffer[] }>;
export type PublicBundlePreview = {
  promotionId: string; promotionVersion: number; cartVersion: number;
  lines: { variantId: string; sku: string; title: string; quantity: number; addQuantity: number;
    available: number; unitPrice: Money; lineTotal: Money }[];
  itemSubtotal: Money;
  promotion: CartPromotionView;
  previousPayable: Money;
  addedBundleDiscount: Money;
  previewKey: string;
};
export type PublicBundlePreviewResponse = ApiSuccess<PublicBundlePreview>;
