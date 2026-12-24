import type {
  CheckoutAddress,
  CheckoutPreviewResponse,
  ShippingQuote as ShippingQuoteContract,
} from '@iranyaragh/contracts';
import type { Prisma, ShippingMethod, ShippingQuote } from '@prisma/client';

export const SHIPPING_QUOTE_PORT = Symbol('SHIPPING_QUOTE_PORT');

export type ValidatedShippingQuote = ShippingQuote & {
  shippingMethod: ShippingMethod;
};

/**
 * Unmounted checkout rehearsal only. The acknowledgement is validated by the
 * synthetic candidate adapter, never by a client-side amount. The checkout
 * service separately guards the actual database before permitting this seam.
 */
export type DynamicCheckoutRehearsal = {
  acknowledgementFingerprint: string;
  recordAcknowledgement(tx: Prisma.TransactionClient, input: {
    quoteId: string; orderId: string; customerId: string; userId: string; requestId: string; now: Date;
  }): Promise<void>;
};

export interface ShippingQuotePort {
  readonly dynamicCheckoutRehearsal?: DynamicCheckoutRehearsal;
  previewForUser(
    userId: string,
    address: CheckoutAddress,
  ): Promise<CheckoutPreviewResponse>;

  requireValidQuote(
    tx: Prisma.TransactionClient,
    input: {
      quoteId: string;
      customerId: string;
      cartId: string;
      cartVersion: number;
      address: CheckoutAddress;
      now: Date;
    },
  ): Promise<ValidatedShippingQuote>;
}

export function shippingQuoteContract(
  quote: ShippingQuote,
): ShippingQuoteContract {
  return {
    quoteId: quote.id,
    method: quote.methodCode,
    title: quote.methodTitle,
    amount: { amount: quote.amount.toString(), currency: 'IRR' },
    promotionDiscount: { amount: quote.promotionDiscount.toString(), currency: 'IRR' },
    ...(quote.shippingDiscount !== null ? { shippingDiscount: { amount: quote.shippingDiscount.toString(), currency: 'IRR' } } : {}),
    policyRevision: quote.policyRevision,
    pricePolicyRevision: quote.pricePolicyRevision,
    cartVersion: quote.cartVersion,
    expiresAt: quote.expiresAt.toISOString(),
  };
}
