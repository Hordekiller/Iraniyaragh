import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CartResponse, PublicBundleOffersResponse, PublicBundlePreviewResponse, TradeQuickOrderCommit, TradeQuickOrderInput, TradeQuickOrderPreviewResponse } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import {
  CART_REPLAY_TTL_MS,
  CUSTOMER_CART_SCOPES,
  MAX_CART_LINES,
} from './cart.constants';
import {
  cartLineLimitExceeded,
  cleanupCustomerCartMutations,
  hashCartValue,
  normalizeCartMutationKey,
  normalizeCartServiceVariantId,
  runCartSerializable,
  validateCartQuantity,
} from './cart-runtime';
import { buildCartView, buildEmptyCartView, cartInclude, pricingLines } from './cart-view';
import { normalizeTradeQuickOrder, priceTradeQuickOrder, requireTradeCustomer } from './trade-quick-order';
import { bundleQuoteChanged, listPublicBundleOffers, normalizePublicBundleReference, pricePublicBundle, requirePublicBundleCustomer } from './public-bundle-preview';
import { publicBundleApprovalIds } from './public-bundle';
import { promotionsService } from '../promotions/promotions.service';

type CartMutationResult = {
  cartId: string | null;
  response: CartResponse;
};

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  async getForUser(userId: string): Promise<CartResponse> {
    const customer = await this.customer(userId);
    const cart = await this.prisma.cart.findUnique({
      where: { customerId: customer.id },
      include: { ...cartInclude(), couponIntent: true },
    });
    if (!cart) return { data: { cart: buildEmptyCartView() } };

    const now = new Date();
    const view = buildCartView(cart, now);
    // Promotions are always recomputed from the current catalog price and rules.
    const outcome = await promotionsService.price(this.prisma, {
      customerId: customer.id,
      lines: pricingLines(cart),
      shipping: 0n,
      shippingKnown: false,
      couponCode: cart.couponIntent?.code ?? null,
      now,
    });
    return { data: { cart: { ...view, promotion: promotionsService.cartView(outcome) } } };
  }

  async addForUser(
    userId: string,
    input: { variantId: string; quantity: number },
    key: string,
  ): Promise<CartResponse> {
    const variantId = normalizeCartServiceVariantId(input.variantId);
    validateCartQuantity(input.quantity);
    const idempotencyKey = normalizeCartMutationKey(key);
    const customer = await this.customer(userId);

    return this.runMutation(
      customer.id,
      CUSTOMER_CART_SCOPES.add,
      idempotencyKey,
      { variantId, quantity: input.quantity },
      (tx) =>
        this.writeLine(tx, customer.id, variantId, (currentQuantity) =>
          currentQuantity === null
            ? input.quantity
            : currentQuantity + input.quantity,
        ),
    );
  }

  async reorderForUser(
    userId: string,
    orderId: string,
    key: string,
  ): Promise<CartResponse> {
    const idempotencyKey = normalizeCartMutationKey(key);
    const customer = await this.customer(userId);

    return this.runMutation(
      customer.id,
      CUSTOMER_CART_SCOPES.reorder,
      idempotencyKey,
      { orderId },
      async (tx, now) => {
        const order = await tx.order.findFirst({
          where: {
            id: orderId,
            customerId: customer.id,
            customDoorOrder: null,
          },
          select: {
            status: true,
            items: {
              select: { variantId: true, quantity: true },
              take: MAX_CART_LINES + 1,
            },
          },
        });
        if (!order)
          throw new NotFoundException({
            code: 'ORDER_NOT_FOUND',
            message: 'Order not found.',
          });
        if (
          !order.items.length ||
          !['PAID', 'CREDIT_APPROVED', 'RETURNED'].includes(order.status)
        ) {
          throw new ConflictException({
            code: 'ORDER_STATE_CONFLICT',
            message: 'This order cannot be reordered.',
          });
        }
        if (order.items.length > MAX_CART_LINES) throw cartLineLimitExceeded();

        return this.addSavedItems(tx, customer.id, order.items, now);
      },
    );
  }

  async addProjectForUser(userId: string, projectId: string, expectedVersion: number, key: string): Promise<CartResponse> {
    const customer = await this.customer(userId);
    return this.runMutation(
      customer.id,
      CUSTOMER_CART_SCOPES.addProject,
      normalizeCartMutationKey(key),
      { projectId, expectedVersion },
      async (tx, now) => {
        const project = await tx.customerProjectList.findFirst({
          where: { id: projectId, customerId: customer.id, customer: { status: 'ACTIVE' } },
          select: { version: true, items: { select: { variantId: true, quantity: true }, take: MAX_CART_LINES + 1 } },
        });
        if (!project) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Project list not found.' });
        if (project.version !== expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'Refresh the updated project list.' });
        if (!project.items.length) throw new UnprocessableEntityException({ code: 'CART_EMPTY', message: 'Project list is empty.' });
        if (project.items.length > MAX_CART_LINES) throw cartLineLimitExceeded();
        return this.addSavedItems(tx, customer.id, project.items, now);
      },
    );
  }

  async previewTradeQuickOrder(userId: string, input: TradeQuickOrderInput): Promise<TradeQuickOrderPreviewResponse> {
    const request = normalizeTradeQuickOrder(input);
    const customer = await this.customer(userId);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await requireTradeCustomer(tx, customer.id);
      return { data: (await priceTradeQuickOrder(tx, customer.id, request, new Date())).preview };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async addTradeQuickOrder(userId: string, input: TradeQuickOrderCommit, key: string): Promise<CartResponse> {
    const request = normalizeTradeQuickOrder(input);
    if (typeof input.previewKey !== 'string' || !/^[a-f0-9]{64}$/u.test(input.previewKey)) {
      throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'A current trade basket preview is required.' });
    }
    const customer = await this.customer(userId);
    await requireTradeCustomer(this.prisma, customer.id);
    return this.runMutation(customer.id, CUSTOMER_CART_SCOPES.tradeQuickOrder, normalizeCartMutationKey(key),
      { request, previewKey: input.previewKey }, async (tx, now) => {
        await requireTradeCustomer(tx, customer.id);
        const { preview, items } = await priceTradeQuickOrder(tx, customer.id, request, now);
        if (!preview.previewKey || input.previewKey !== preview.previewKey) {
          throw new ConflictException({ code: 'QUOTE_CHANGED', message: 'Trade basket prices or availability changed. Review the preview again.' });
        }
        return this.addSavedItems(tx, customer.id, items, now);
      });
  }

  async listPublicBundlesForUser(userId: string): Promise<PublicBundleOffersResponse> {
    const approved = publicBundleApprovalIds();
    if (!approved.length) return { data: { items: [] } };
    const customer = await this.customer(userId);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await requirePublicBundleCustomer(tx, customer.id, userId);
      return { data: { items: await listPublicBundleOffers(tx, customer.id, approved, new Date()) } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /** Private, read-only current-cart quote. */
  async previewPublicBundleForUser(userId: string, promotionId: string, expectedVersion: number): Promise<PublicBundlePreviewResponse> {
    const request = normalizePublicBundleReference(promotionId, expectedVersion);
    const customer = await this.customer(userId);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await requirePublicBundleCustomer(tx, customer.id, userId);
      return { data: (await pricePublicBundle(tx, customer.id, request.promotionId, request.expectedVersion, new Date())).preview };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /** A complete set can only be committed from a current server-priced preview. */
  async addPublicBundleForUser(userId: string, promotionId: string, expectedVersion: number, previewKey: string, key: string): Promise<CartResponse> {
    const request = normalizePublicBundleReference(promotionId, expectedVersion);
    if (typeof previewKey !== 'string' || !/^[a-f0-9]{64}$/u.test(previewKey) || typeof key !== 'string') {
      throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'A current bundle preview and idempotency key are required.' });
    }
    const idempotencyKey = normalizeCartMutationKey(key);
    const customer = await this.customer(userId);
    return this.runMutation(customer.id, CUSTOMER_CART_SCOPES.addPublicBundle, idempotencyKey,
      { ...request, previewKey }, async (tx, now) => {
        const { preview, items } = await pricePublicBundle(tx, customer.id, request.promotionId, request.expectedVersion, now)
          .catch(error => {
            if (error instanceof UnprocessableEntityException) throw bundleQuoteChanged();
            throw error;
          });
        if (preview.previewKey !== previewKey) throw bundleQuoteChanged();
        const added = await this.addSavedItems(tx, customer.id, items, now);
        const actual = added.response.data.cart;
        const byVariant = new Map(actual.lines.map(line => [line.variantId, line]));
        if (!added.cartId || actual.lines.length !== preview.lines.length ||
          actual.quote.subtotal.amount !== preview.itemSubtotal.amount ||
          preview.lines.some(line => {
            const stored = byVariant.get(line.variantId);
            return !stored || stored.quantity !== line.quantity || stored.available !== line.available ||
              stored.unitPrice.amount !== line.unitPrice.amount || stored.lineTotal.amount !== line.lineTotal.amount ||
              stored.sku !== line.sku || stored.title !== line.title;
          })) throw bundleQuoteChanged();
        // The final cart exactly matches the preview's projected lines within the
        // same serializable snapshot. Payment/stock reservations remain checkout-only.
        return {
          cartId: added.cartId,
          response: { data: { cart: { ...actual, promotion: preview.promotion } } },
        };
      }, tx => requirePublicBundleCustomer(tx, customer.id, userId));
  }

  private async addSavedItems(
    tx: Prisma.TransactionClient,
    customerId: string,
    items: Array<{ variantId: string; quantity: number }>,
    now: Date,
  ): Promise<CartMutationResult> {
    const quantities = new Map<string, number>();
    for (const item of items) {
      quantities.set(
        item.variantId,
        (quantities.get(item.variantId) ?? 0) + item.quantity,
      );
    }
    const variants = await tx.productVariant.findMany({
      where: {
        id: { in: [...quantities.keys()] },
        isActive: true,
        status: 'ACTIVE',
        product: { status: 'ACTIVE' },
      },
      select: {
        id: true,
        inventory: {
          where: {
            warehouse: { isActive: true },
            location: { isActive: true },
          },
          select: { available: true },
        },
      },
    });
    if (variants.length !== quantities.size) {
      throw new NotFoundException({
        code: 'SKU_NOT_FOUND',
        message: 'A saved item is no longer sold.',
      });
    }

    const cart = await tx.cart.upsert({
      where: { customerId },
      create: { customerId },
      update: {},
      include: { items: { select: { variantId: true, quantity: true } } },
    });
    const current = new Map(
      cart.items.map((item) => [item.variantId, item.quantity]),
    );
    if (
      new Set([...current.keys(), ...quantities.keys()]).size >
      MAX_CART_LINES
    )
      throw cartLineLimitExceeded();

    const lines = variants.map((variant) => {
      const quantity =
        (quantities.get(variant.id) ?? 0) + (current.get(variant.id) ?? 0);
      validateCartQuantity(quantity);
      const available = variant.inventory.reduce(
        (total, balance) => total + balance.available,
        0,
      );
      if (quantity > available) {
        throw new UnprocessableEntityException({
          code: 'INSUFFICIENT_STOCK',
          message:
            'Current stock cannot cover the requested quantity.',
        });
      }
      return { variantId: variant.id, quantity };
    });

    for (const { variantId, quantity } of lines) {
      await tx.cartItem.upsert({
        where: { cartId_variantId: { cartId: cart.id, variantId } },
        create: { cartId: cart.id, variantId, quantity },
        update: { quantity },
      });
    }
    await tx.cart.update({
      where: { id: cart.id },
      data: { version: { increment: 1 } },
    });
    return this.persistedCartResult(tx, cart.id, now);
  }

  async removeForUser(
    userId: string,
    variantIdInput: string,
    key: string,
  ): Promise<CartResponse> {
    const variantId = normalizeCartServiceVariantId(variantIdInput);
    const idempotencyKey = normalizeCartMutationKey(key);
    const customer = await this.customer(userId);

    return this.runMutation(
      customer.id,
      CUSTOMER_CART_SCOPES.remove,
      idempotencyKey,
      { variantId },
      async (tx, now) => {
        const cart = await tx.cart.findUnique({
          where: { customerId: customer.id },
        });
        if (!cart) {
          return {
            cartId: null,
            response: { data: { cart: buildEmptyCartView(now) } },
          };
        }

        const deleted = await tx.cartItem.deleteMany({
          where: { cartId: cart.id, variantId },
        });
        if (deleted.count > 0) {
          await tx.cart.update({
            where: { id: cart.id },
            data: { version: { increment: 1 } },
          });
        }

        return this.persistedCartResult(tx, cart.id, now);
      },
    );
  }

  async setForUser(
    userId: string,
    variantIdInput: string,
    quantity: number,
    key: string,
  ): Promise<CartResponse> {
    const variantId = normalizeCartServiceVariantId(variantIdInput);
    validateCartQuantity(quantity);
    const idempotencyKey = normalizeCartMutationKey(key);
    const customer = await this.customer(userId);

    return this.runMutation(
      customer.id,
      CUSTOMER_CART_SCOPES.set,
      idempotencyKey,
      { variantId, quantity },
      (tx) => this.writeLine(tx, customer.id, variantId, () => quantity),
    );
  }

  private async writeLine(
    tx: Prisma.TransactionClient,
    customerId: string,
    variantId: string,
    resolveQuantity: (currentQuantity: number | null) => number,
  ): Promise<CartMutationResult> {
    await this.requireSellableVariant(tx, variantId);
    const cart = await tx.cart.upsert({
      where: { customerId },
      create: { customerId },
      update: {},
    });
    const line = await tx.cartItem.findUnique({
      where: { cartId_variantId: { cartId: cart.id, variantId } },
    });
    if (
      !line &&
      (await tx.cartItem.count({ where: { cartId: cart.id } })) >= MAX_CART_LINES
    ) {
      throw cartLineLimitExceeded();
    }

    const quantity = resolveQuantity(line?.quantity ?? null);
    validateCartQuantity(quantity);
    if (line?.quantity === quantity) {
      return this.persistedCartResult(tx, cart.id);
    }

    await tx.cartItem.upsert({
      where: { cartId_variantId: { cartId: cart.id, variantId } },
      create: { cartId: cart.id, variantId, quantity },
      update: { quantity },
    });
    await tx.cart.update({
      where: { id: cart.id },
      data: { version: { increment: 1 } },
    });

    return this.persistedCartResult(tx, cart.id);
  }

  private async runMutation(
    customerId: string,
    scope: (typeof CUSTOMER_CART_SCOPES)[keyof typeof CUSTOMER_CART_SCOPES],
    idempotencyKey: string,
    payload: Record<string, unknown>,
    operation: (
      tx: Prisma.TransactionClient,
      now: Date,
    ) => Promise<CartMutationResult>,
    authorize?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<CartResponse> {
    const keyHash = hashCartValue(idempotencyKey);
    const fingerprint = hashCartValue(JSON.stringify({ scope, payload }));

    return runCartSerializable(() =>
      this.prisma.$transaction(
        async (tx) => {
          const now = new Date();
          if (authorize) await authorize(tx);
          await cleanupCustomerCartMutations(tx, customerId, now);
          const prior = await this.findReplay(
            tx,
            customerId,
            scope,
            keyHash,
            idempotencyKey,
            now,
          );
          if (prior) {
            const legacyFingerprint = hashCartValue(JSON.stringify(payload));
            const fingerprintMatches =
              prior.fingerprint === fingerprint ||
              (prior.idempotencyKey !== null &&
                prior.fingerprint === legacyFingerprint);
            if (!fingerprintMatches) {
              throw new ConflictException({
                code: 'IDEMPOTENCY_CONFLICT',
                message: 'Idempotency key payload conflict.',
              });
            }
            return prior.responseJson as unknown as CartResponse;
          }

          const result = await operation(tx, now);
          await tx.cartMutation.create({
            data: {
              cartId: result.cartId,
              customerId,
              scope,
              idempotencyKey: null,
              keyHash,
              fingerprint,
              responseJson: result.response as unknown as Prisma.InputJsonValue,
              expiresAt: new Date(now.getTime() + CART_REPLAY_TTL_MS),
            },
          });
          return result.response;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  private async findReplay(
    tx: Prisma.TransactionClient,
    customerId: string,
    scope: string,
    keyHash: string,
    legacyKey: string,
    now: Date,
  ) {
    const scoped = await tx.cartMutation.findUnique({
      where: {
        customerId_scope_keyHash: { customerId, scope, keyHash },
      },
    });
    if (scoped && scoped.expiresAt > now) return scoped;
    if (scoped) {
      await tx.cartMutation.delete({ where: { id: scoped.id } });
    }

    const legacy = await tx.cartMutation.findUnique({
      where: {
        customerId_idempotencyKey: {
          customerId,
          idempotencyKey: legacyKey,
        },
      },
    });
    if (legacy && legacy.expiresAt > now) return legacy;
    if (legacy) {
      await tx.cartMutation.delete({ where: { id: legacy.id } });
    }
    return null;
  }

  private async persistedCartResult(
    tx: Prisma.TransactionClient,
    cartId: string,
    quotedAt = new Date(),
  ): Promise<CartMutationResult> {
    const cart = await tx.cart.findUniqueOrThrow({
      where: { id: cartId },
      include: cartInclude(),
    });
    return {
      cartId,
      response: { data: { cart: buildCartView(cart, quotedAt) } },
    };
  }

  private async requireSellableVariant(
    tx: Prisma.TransactionClient,
    variantId: string,
  ): Promise<void> {
    const variant = await tx.productVariant.findFirst({
      where: {
        id: variantId,
        isActive: true,
        status: 'ACTIVE',
        product: { status: 'ACTIVE' },
      },
      select: { id: true },
    });
    if (!variant) {
      throw new NotFoundException({
        code: 'SKU_NOT_FOUND',
        message: 'Variant not found.',
      });
    }
  }

  private async customer(userId: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!customer) {
      throw new ConflictException({
        code: 'CUSTOMER_ACCOUNT_REQUIRED',
        message: 'Initialize an owned customer profile before using the customer cart.',
      });
    }
    return customer;
  }

}
