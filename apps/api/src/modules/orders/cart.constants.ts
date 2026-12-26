export const MAX_CART_LINES = 100;
/**
 * Technical per-line bound, not a business limit: it keeps unitPrice * quantity
 * inside the BIGINT money columns at checkout. Must match the CartItem CHECK and
 * the contracts' MAX_CART_LINE_QUANTITY. Available stock is the real limit.
 */
export const MAX_CART_QUANTITY = 999_999;
export const CART_REPLAY_TTL_MS = 24 * 60 * 60 * 1000;
export const GUEST_CART_IDLE_TTL_MS = 24 * 60 * 60 * 1000;
export const CART_EXPIRED_CLEANUP_BATCH = 100;
export const CART_SERIALIZABLE_RETRIES = 5;
export const CART_RETRY_BASE_DELAY_MS = 5;

export const CUSTOMER_CART_SCOPES = {
  add: 'cart.add:/api/v1/cart/lines',
  set: 'cart.set:/api/v1/cart/lines/:variantId',
  remove: 'cart.remove:/api/v1/cart/lines/:variantId',
  mergeGuest: 'cart.merge:/api/v1/cart/merge-guest',
  reorder: 'cart.reorder:/api/v1/cart/reorder/:orderId',
  tradeQuickOrder: 'cart.trade-quick-order:/api/v1/cart/trade-quick-order',
  addPublicBundle: 'cart.public-bundle:/api/v1/cart/public-bundle',
  addProject: 'cart.project:/api/v1/customers/me/projects/:id/cart',
} as const;

export const GUEST_CART_SCOPES = {
  add: 'guest-cart.add:/api/v1/guest-cart/lines',
  set: 'guest-cart.set:/api/v1/guest-cart/lines/:variantId',
  remove: 'guest-cart.remove:/api/v1/guest-cart/lines/:variantId',
} as const;
