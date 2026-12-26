import type {
  OrderCancelResponse,
  CommerceEstimateInput,
  CommerceEstimate,
  SalesSource,
  CartMergeResponse,
  CartResponse,
  CheckoutAddress,
  CheckoutPreviewResponse,
  DeliveryGeography,
  CheckoutResponse,
  CustomerOrderDetailResponse,
  CustomerOrderListResponse,
  PaymentInitiationResponse,
  PublicPromotionListResponse,
} from '@iranyaragh/contracts'
import { AuthApiError } from '../../lib/auth/errors'
import { jsonRequest } from '../../lib/auth/request'
import type { RequestOptions } from '../../lib/auth/request'
import { readGuestCartCsrfCookie } from '../cart/guest-session'
import type { AuthenticatedJsonRequest } from '../../state/auth-context'
import type { ApiSuccess } from '../../lib/auth/types'
import type { CartOwner, CommerceApi } from './types'
import { initializeCustomerAccount } from '../customer-account'

type PublicJsonRequest = <T>(
  path: string,
  options?: RequestOptions,
) => Promise<ApiSuccess<T>>

export class CommerceHttpClient implements CommerceApi {
  private guestSessionPromise: Promise<string> | null = null

  constructor(
    private readonly request: AuthenticatedJsonRequest,
    private readonly baseUrl = '',
    private readonly documentSource: Pick<
      Document,
      'cookie'
    > | null = globalThis.document ?? null,
    private readonly publicRequest: PublicJsonRequest = jsonRequest,
  ) {}

  async getCommerceEstimate(input: CommerceEstimateInput, owner: CartOwner): Promise<CommerceEstimate> {
    const path = '/api/v1/commerce/estimate'
    const options = { method: 'POST' as const, baseUrl: this.baseUrl, json: input }
    if (owner === 'customer') {
      const request = this.request.forCurrentPrincipal()
      return (await request<CommerceEstimate>(`${path}/customer`, options)).data
    }
    return (await this.publicRequest<CommerceEstimate>(path, { ...options, credentials: 'omit' })).data
  }

  async getDeliveryGeography(): Promise<DeliveryGeography> {
    return (await this.publicRequest<DeliveryGeography>('/api/v1/checkout/destinations', { baseUrl: this.baseUrl, credentials: 'omit' })).data
  }

  async getCart(owner: CartOwner) {
    const response = await this.cartRequest<CartResponse['data']>(
      owner,
      this.cartPath(owner),
    )
    return response.data.cart
  }

  async addLine(
    owner: CartOwner,
    variantId: string,
    quantity: number,
    idempotencyKey: string,
  ) {
    const response = await this.cartMutation(
      owner,
      `${this.cartPath(owner)}/lines`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        json: { variantId, quantity },
      },
    )
    return response.data.cart
  }

  async setLine(
    owner: CartOwner,
    variantId: string,
    quantity: number,
    idempotencyKey: string,
  ) {
    const response = await this.cartMutation(
      owner,
      `${this.cartPath(owner)}/lines/${encodeURIComponent(variantId)}`,
      {
        method: 'PUT',
        headers: { 'Idempotency-Key': idempotencyKey },
        json: { variantId, quantity },
      },
    )
    return response.data.cart
  }

  async removeLine(
    owner: CartOwner,
    variantId: string,
    idempotencyKey: string,
  ) {
    const response = await this.cartMutation(
      owner,
      `${this.cartPath(owner)}/lines/${encodeURIComponent(variantId)}`,
      {
        method: 'DELETE',
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    )
    return response.data.cart
  }

  async reorder(orderId: string, idempotencyKey: string) {
    const response = await this.cartMutation('customer', `/api/v1/cart/reorder/${encodeURIComponent(orderId)}`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
    })
    return response.data.cart
  }

  async mergeGuestCart(idempotencyKey: string) {
    const csrfToken = this.readGuestCsrf()
    const response = await this.customerRequest<CartMergeResponse['data']>(
      '/api/v1/cart/merge-guest',
      {
        baseUrl: this.baseUrl,
        method: 'POST',
        credentials: 'include',
        headers: {
          'Idempotency-Key': idempotencyKey,
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
      },
    )
    return response.data
  }

  async applyCoupon(code: string) {
    const response = await this.customerRequest<CartResponse['data']>('/api/v1/cart/coupon', {
      baseUrl: this.baseUrl, method: 'PUT', credentials: 'include', json: { code },
    })
    return response.data.cart
  }

  async removeCoupon() {
    const response = await this.customerRequest<CartResponse['data']>('/api/v1/cart/coupon', {
      baseUrl: this.baseUrl, method: 'DELETE', credentials: 'include',
    })
    return response.data.cart
  }

  async getPublicPromotions() {
    const response = await this.publicRequest<PublicPromotionListResponse['data']>('/api/v1/promotions/public', {
      baseUrl: this.baseUrl, credentials: 'omit',
    })
    return response.data.items
  }

  async previewCheckout(address: CheckoutAddress) {
    const response = await this.request<CheckoutPreviewResponse['data']>(
      '/api/v1/checkout/preview',
      {
        baseUrl: this.baseUrl,
        method: 'POST',
        credentials: 'include',
        json: { address },
      },
    )
    return response.data
  }

  async createCheckout(
    address: CheckoutAddress,
    shippingQuoteId: string,
    idempotencyKey: string,
    salesSource?: SalesSource,
    redemptionKey?: string,
  ) {
    const response = await this.request<CheckoutResponse['data']>(
      '/api/v1/checkout',
      {
        baseUrl: this.baseUrl,
        method: 'POST',
        credentials: 'include',
        headers: { 'Idempotency-Key': idempotencyKey },
        json: { address, shippingQuoteId, ...(redemptionKey && { redemptionKey }), ...(salesSource && { salesSource }) },
      },
    )
    return response.data.order
  }

  async listOrders(page = 1) {
    const response = await this.request<CustomerOrderListResponse['data']>(
      `/api/v1/orders?page=${page}&perPage=25&sortDir=desc`,
      { baseUrl: this.baseUrl, credentials: 'include' },
    )
    return response.data
  }

  async getOrder(id: string) {
    const response = await this.request<CustomerOrderDetailResponse['data']>(
      `/api/v1/orders/${encodeURIComponent(id)}`,
      { baseUrl: this.baseUrl, credentials: 'include' },
    )
    return response.data.order
  }

  async initiatePayment(id: string, idempotencyKey: string) {
    const response = await this.request<PaymentInitiationResponse['data']>(
      `/api/v1/orders/${encodeURIComponent(id)}/pay`,
      {
        baseUrl: this.baseUrl,
        method: 'POST',
        credentials: 'include',
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    )
    return response.data.payment
  }

  async cancelOrder(id: string, idempotencyKey: string) {
    const response = await this.request<OrderCancelResponse['data']>(
      `/api/v1/orders/${encodeURIComponent(id)}/cancel`,
      { baseUrl: this.baseUrl, method: 'POST', credentials: 'include', headers: { 'Idempotency-Key': idempotencyKey } },
    )
    return response.data.order
  }

  private cartPath(owner: CartOwner): '/api/v1/cart' | '/api/v1/guest-cart' {
    return owner === 'customer' ? '/api/v1/cart' : '/api/v1/guest-cart'
  }

  private cartRequest<T>(owner: CartOwner, path: string) {
    const options = { baseUrl: this.baseUrl, credentials: 'include' as const }
    return owner === 'customer'
      ? this.customerRequest<T>(path, options)
      : this.publicRequest<T>(path, options)
  }

  private async cartMutation(
    owner: CartOwner,
    path: string,
    options: RequestOptions,
  ): Promise<ApiSuccess<CartResponse['data']>> {
    if (owner === 'customer') {
      return this.customerRequest<CartResponse['data']>(path, {
        ...options,
        baseUrl: this.baseUrl,
        credentials: 'include',
      })
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const csrfToken = await this.ensureGuestSession()
      try {
        return await this.publicRequest<CartResponse['data']>(path, {
          ...options,
          baseUrl: this.baseUrl,
          credentials: 'include',
          headers: {
            ...options.headers,
            'X-CSRF-Token': csrfToken,
          },
        })
      } catch (error) {
        if (attempt === 0 && isGuestProofFailure(error)) continue
        throw error
      }
    }
    throw new Error('Unreachable Guest Cart mutation state.')
  }

  private async customerRequest<T>(path: string, options: RequestOptions): Promise<ApiSuccess<T>> {
    const scopedRequest = this.request.forCurrentPrincipal()
    try {
      return await scopedRequest<T>(path, options)
    } catch (error) {
      if (!(error instanceof AuthApiError) || error.code !== 'CUSTOMER_ACCOUNT_REQUIRED') throw error
      await initializeCustomerAccount(scopedRequest, this.baseUrl)
      // The first request was authoritatively rejected before any cart write.
      // Replay exactly once, with its original body and idempotency key.
      return scopedRequest<T>(path, options)
    }
  }

  private async ensureGuestSession(): Promise<string> {
    const existing = this.readGuestCsrf()
    if (existing) return existing
    const pending =
      this.guestSessionPromise ??
      (this.guestSessionPromise = this.bootstrapGuestSession())
    try {
      return await pending
    } finally {
      if (this.guestSessionPromise === pending) this.guestSessionPromise = null
    }
  }

  private async bootstrapGuestSession(): Promise<string> {
    await this.publicRequest<void>('/api/v1/guest-cart/session', {
      baseUrl: this.baseUrl,
      method: 'POST',
      credentials: 'include',
      allowNoContent: true,
    })
    const issued = this.readGuestCsrf()
    if (issued) return issued
    throw new AuthApiError({
      code: 'AUTH_CSRF_INVALID',
      message: 'Guest Cart session cookie is unavailable.',
      statusCode: 403,
    })
  }

  private readGuestCsrf(): string | null {
    return this.documentSource
      ? readGuestCartCsrfCookie(this.documentSource)
      : null
  }
}

function isGuestProofFailure(error: unknown): boolean {
  return error instanceof AuthApiError && error.code === 'AUTH_CSRF_INVALID'
}
