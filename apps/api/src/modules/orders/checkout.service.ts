import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  CheckoutAddress,
  CheckoutOrderLineSnapshot,
  CheckoutResponse,
  SalesSource,
} from "@iranyaragh/contracts";
import { Prisma } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { PrismaService } from "../../database/prisma.service";
import { recordTransition } from "../../common/state-machine";
import { AuditLogService } from "../audit/audit-log.service";
import {
  isPrismaTransactionConflict,
  withSerializableRetry,
} from "../../common/serializable-retry";
import { percentageOptions, staleTier, tierSettings, digest as termsHash } from "../loyalty/percent-redemption";
import { cartInclude, pricingLines } from "./cart-view";
import {
  CouponRejection,
  conflictFromRejection,
  promotionsService,
} from "../promotions/promotions.service";
import { trackedSalesSource } from "../sales-channels/track-sales-source";
import { normalizeCheckoutAddress } from "./checkout-address";
import {
  SHIPPING_QUOTE_PORT,
  type ShippingQuotePort,
  shippingQuoteContract,
} from "./shipping-quote.port";

const CHECKOUT_SCOPE = "checkout.create:/api/v1/checkout";
const DYNAMIC_REHEARSAL_SCOPE = "checkout.create:dynamic-shipping-estimate-rehearsal";
const CHECKOUT_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
const RESERVATION_TTL_MS = 15 * 60 * 1000;

class CheckoutContentionError extends Error {}

const rehearsalUnavailable = () => new ConflictException({
  code: "SHIPPING_QUOTE_CHANGED", message: "The dynamic shipping estimate is not available through this checkout.",
});

/** Explicit DB-isolated rehearsal, not a deployable feature flag. Never accept
 * a request-supplied mode or production notice policy at this seam. */
function assertRehearsalEnvironment() {
  const raw = process.env.DATABASE_URL;
  if (process.env.NODE_ENV !== "test" || process.env.SHIPPING_DYNAMIC_CONSUMPTION_TEST !== "1" || !raw) {
    throw rehearsalUnavailable();
  }
  let url: URL;
  try { url = new URL(raw); } catch { throw rehearsalUnavailable(); }
  if (url.hostname !== "127.0.0.1" || !url.port || url.pathname !== "/shipping_dynamic_consumption_test" ||
      (url.searchParams.get("schema") ?? "public") !== "public") throw rehearsalUnavailable();
}

async function assertRehearsalDatabase(tx: Prisma.TransactionClient) {
  assertRehearsalEnvironment();
  const [row] = await tx.$queryRaw<{ db: string; address: string | null }[]>`
    SELECT current_database() AS db, host(inet_server_addr()) AS address
  `;
  if (row?.db !== "shipping_dynamic_consumption_test" || row.address !== "127.0.0.1") throw rehearsalUnavailable();
}


@Injectable()
export class CheckoutService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly auditLog: AuditLogService,
    @Inject(SHIPPING_QUOTE_PORT)
    private readonly shippingQuotes: ShippingQuotePort,
  ) {}

  previewForUser(userId: string, address: CheckoutAddress) {
    return this.shippingQuotes.previewForUser(userId, address);
  }

  async createForUser(
    userId: string,
    input: { address: CheckoutAddress; shippingQuoteId: string; redemptionKey?: string; salesSource?: SalesSource },
    idempotencyKey: string,
    requestId: string,
  ): Promise<CheckoutResponse> {
    const dynamic = this.shippingQuotes.dynamicCheckoutRehearsal;
    if (dynamic) {
      assertRehearsalEnvironment();
      if (!/^[a-f0-9]{64}$/u.test(dynamic.acknowledgementFingerprint)) throw rehearsalUnavailable();
      // Verify the actual connection before even loading a customer; a
      // synthetic URL in process.env must not mislabel another Prisma client.
      await this.prisma.$transaction(tx => assertRehearsalDatabase(tx));
    }
    const scope = dynamic ? DYNAMIC_REHEARSAL_SCOPE : CHECKOUT_SCOPE;
    const address = normalizeCheckoutAddress(input.address);
    const customer = await this.prisma.customer.findUnique({
      where: { userId },
    });
    if (!customer) {
      throw new ConflictException({
        code: "CONFLICT",
        message: "Customer profile is not linked to the authenticated user.",
      });
    }

    const keyHash = hash(idempotencyKey);
    const fingerprint = hash(
      JSON.stringify({ address, shippingQuoteId: input.shippingQuoteId, ...(input.redemptionKey && { redemptionKey: input.redemptionKey }), ...(input.salesSource && { salesSource: input.salesSource }), ...(dynamic && { acknowledgementFingerprint: dynamic.acknowledgementFingerprint }) }),
    );

    return withSerializableRetry({
      isContention: (error) =>
        error instanceof CheckoutContentionError ||
        isPrismaTransactionConflict(error),
      conflictMessage:
        "Checkout changed concurrently; retry with the same idempotency key.",
      operation: () =>
        this.prisma.$transaction(
          async (tx) => {
            const now = new Date();
            if (dynamic) await assertRehearsalDatabase(tx);
            await tx.checkoutIdempotencyRecord.deleteMany({
              where: {
                customerId: customer.id,
                scope,
                keyHash,
                expiresAt: { lte: now },
              },
            });

            const prior = await tx.checkoutIdempotencyRecord.findUnique({
              where: {
                customerId_scope_keyHash: {
                  customerId: customer.id,
                  scope,
                  keyHash,
                },
              },
            });
            if (prior) {
              if (prior.fingerprint !== fingerprint) {
                throw new ConflictException({
                  code: "IDEMPOTENCY_CONFLICT",
                  message: "Idempotency key payload conflict.",
                });
              }
              if (prior.responseJson) {
                return prior.responseJson as unknown as CheckoutResponse;
              }
              throw new CheckoutContentionError(
                "Checkout claim is incomplete.",
              );
            }

            const claim = await tx.checkoutIdempotencyRecord.create({
              data: {
                customerId: customer.id,
                scope,
                keyHash,
                fingerprint,
                expiresAt: new Date(now.getTime() + CHECKOUT_RECORD_TTL_MS),
              },
            });

            const cart = await tx.cart.findUnique({
              where: { customerId: customer.id },
              include: { ...cartInclude(), couponIntent: true },
            });
            if (!cart || cart.items.length === 0) {
              throw new ConflictException({
                code: "CART_EMPTY",
                message: "Cart is empty.",
              });
            }
            if (
              cart.items.some(
                ({ variant }) =>
                  !variant.isActive ||
                  variant.status !== "ACTIVE" ||
                  variant.product.status !== "ACTIVE",
              )
            ) {
              throw new NotFoundException({
                code: "SKU_NOT_FOUND",
                message: "A cart variant is no longer sellable.",
              });
            }

            const shippingQuote = await this.shippingQuotes.requireValidQuote(
              tx,
              {
                quoteId: input.shippingQuoteId,
                customerId: customer.id,
                cartId: cart.id,
                cartVersion: cart.version,
                address,
                now,
              },
            );

            // v1 uses the existing fixed port, which never supplies the
            // rehearsal acknowledgement. Do not allow either path to cross
            // its pricing mode or silently consume an unacknowledged estimate.
            if ((shippingQuote.mode === "DYNAMIC") !== !!dynamic) throw rehearsalUnavailable();

            const orderLines: CheckoutOrderLineSnapshot[] = cart.items.map(
              ({ variant, quantity }) => {
                const amount = variant.salePrice.toString();
                return {
                  variantId: variant.id,
                  productTitle: variant.product.name,
                  variantTitle: variant.title,
                  sku: variant.sku,
                  quantity,
                  unitPrice: { amount, currency: "IRR" },
                  lineTotal: {
                    amount: (variant.salePrice * BigInt(quantity)).toString(),
                    currency: "IRR",
                  },
                };
              },
            );
            const subtotal = orderLines.reduce(
              (total, line) => total + BigInt(line.lineTotal.amount),
              0n,
            );
            if (
              subtotal !== shippingQuote.subtotal ||
              shippingQuote.pricePolicyRevision !== "catalog-sale-price-v1"
            ) {
              throw new ConflictException({
                code: "QUOTE_CHANGED",
                message: "Cart prices changed and must be reviewed.",
              });
            }

            // Never trust the preview: reprice from current rules, and reject the
            // quote when the discount it was built with no longer holds.
            const priced = await promotionsService.price(tx, {
              customerId: customer.id,
              lines: pricingLines(cart),
              shipping: shippingQuote.amount,
              shippingMethodCode: shippingQuote.methodCode,
              destination: address.destination,
              couponCode: cart.couponIntent?.code ?? null,
              now,
            });
            let discount = priced.result.totalDiscount;
            const sameShippingDiscount = shippingQuote.shippingDiscount === priced.result.shippingDiscount ||
              (shippingQuote.shippingDiscount === null && discount === 0n);
            if (discount !== shippingQuote.promotionDiscount || !sameShippingDiscount) {
              throw new ConflictException({
                code: "QUOTE_CHANGED",
                message: "Promotions changed and the cart must be reviewed.",
              });
            }
            const beforePoints = subtotal + shippingQuote.amount - discount;
            const eligible = subtotal - discount + priced.result.shippingDiscount;
            let hold: Prisma.LoyaltyRedemptionReservationUncheckedCreateWithoutOrderInput | undefined;
            if (input.redemptionKey !== undefined) {
              if (dynamic) throw staleTier();
              await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customer.id} FOR UPDATE`;
              const options = await percentageOptions(tx, { cart, customerId: customer.id, subtotal,
                quoteId: input.shippingQuoteId, shipping: shippingQuote.amount, promotion: discount,
                shippingDiscount: priced.result.shippingDiscount });
              const selected = options.find(o => o.key === input.redemptionKey);
              if (!selected) throw staleTier();
              const settings = await tierSettings(tx);
              hold = { tierVersion: selected.version, tierPercent: selected.percent, termsDigest: termsHash(settings.terms),
                checkoutFingerprint: fingerprint, points: BigInt(selected.points), discountIrr: BigInt(selected.discountIrr),
                eligibleGoodsIrr: eligible, payableBeforeLoyaltyIrr: beforePoints, paymentIrr: BigInt(selected.payableIrr) };
              discount += hold.discountIrr as bigint;
            }
            const grandTotal = subtotal + shippingQuote.amount - discount;

            const reservationExpiresAt = new Date(
              now.getTime() + RESERVATION_TTL_MS,
            );
            const order = await tx.order.create({
              data: {
                number: orderNumber(now),
                customerId: customer.id,
                status: "DRAFT",
                salesSource: await trackedSalesSource(tx, input.salesSource),
                subtotal,
                discount,
                shipping: shippingQuote.amount,
                grandTotal,
                ...(hold && { loyaltyRedemptionReservation: { create: hold } }),
                addressSnapshot: address as Prisma.InputJsonObject,
                shippingMethod: shippingQuote.methodCode,
                shippingMethodTitle: shippingQuote.methodTitle,
                shippingPolicyRevision: shippingQuote.policyRevision,
                pricePolicyRevision: shippingQuote.pricePolicyRevision,
                reservationExpiresAt,
                items: {
                  create: orderLines.map((line, ordinal) => ({
                    variantId: line.variantId,
                    sku: line.sku,
                    title: line.variantTitle ?? line.productTitle,
                    productTitle: line.productTitle,
                    variantTitle: line.variantTitle,
                    ordinal,
                    quantity: line.quantity,
                    unitPrice: BigInt(line.unitPrice.amount),
                    total: BigInt(line.lineTotal.amount),
                  })),
                },
              },
            });

            try {
              await promotionsService.reserve(tx, {
                orderId: order.id,
                customerId: customer.id,
                result: priced.result,
                now,
              });
            } catch (error) {
              if (error instanceof CouponRejection) {
                throw conflictFromRejection(error);
              }
              throw error;
            }

            await recordTransition(
              tx,
              "order",
              order.id,
              "DRAFT",
              "PENDING_PAYMENT",
              {
                actorId: userId,
                requestId,
                reason: "CHECKOUT_COMPLETED",
              },
            );

            const reservations = [];
            for (const line of orderLines) {
              const balances = await tx.inventoryBalance.findMany({
                where: {
                  variantId: line.variantId,
                  available: { gt: 0 },
                  warehouse: { isActive: true },
                  location: { isActive: true },
                },
                select: {
                  id: true,
                  warehouseId: true,
                  locationId: true,
                  available: true,
                  version: true,
                },
                orderBy: [
                  { warehouse: { code: "asc" } },
                  { location: { code: "asc" } },
                  { available: "desc" },
                  { id: "asc" },
                ],
              });
              const available = balances.reduce(
                (sum, balance) => sum + balance.available,
                0,
              );
              if (available < line.quantity) {
                throw new ConflictException({
                  code: "INSUFFICIENT_STOCK",
                  message: "Insufficient available stock.",
                });
              }

              let remaining = line.quantity;
              for (const balance of balances) {
                if (remaining === 0) break;
                const quantity = Math.min(remaining, balance.available);
                const changed = await tx.inventoryBalance.updateMany({
                  where: {
                    id: balance.id,
                    version: balance.version,
                    available: { gte: quantity },
                    warehouse: { isActive: true },
                    location: { isActive: true },
                  },
                  data: {
                    reserved: { increment: quantity },
                    available: { decrement: quantity },
                    version: { increment: 1 },
                  },
                });
                if (changed.count !== 1) {
                  throw new CheckoutContentionError(
                    "Inventory balance changed concurrently.",
                  );
                }

                const reservation = await tx.stockReservation.create({
                  data: {
                    warehouseId: balance.warehouseId,
                    locationId: balance.locationId,
                    variantId: line.variantId,
                    orderId: order.id,
                    quantity,
                    expiresAt: reservationExpiresAt,
                    idempotencyKey: reservationIdempotencyKey(
                      customer.id,
                      keyHash,
                      line.variantId,
                      balance.locationId,
                    ),
                  },
                });
                reservations.push(reservation);
                remaining -= quantity;

                await this.auditLog.record(
                  {
                    action: "inventory.reservation.created",
                    entityType: "stock-reservation",
                    entityId: reservation.id,
                    metadata: {
                      orderId: order.id,
                      warehouseId: balance.warehouseId,
                      locationId: balance.locationId,
                      variantId: line.variantId,
                      quantity,
                    },
                    actorId: userId,
                    requestId,
                  },
                  tx,
                );
              }
            }

            const consumed = await tx.shippingQuote.updateMany({
              where: { id: shippingQuote.id, consumedAt: null, orderId: null },
              data: { consumedAt: now, orderId: order.id },
            });
            if (consumed.count !== 1) {
              throw new CheckoutContentionError(
                "Shipping quote was consumed concurrently.",
              );
            }

            if (dynamic) {
              const linked = await tx.shippingQuoteEvidence.updateMany({
                where: { quoteId: shippingQuote.id, orderId: null },
                data: { orderId: order.id },
              });
              if (linked.count !== 1) throw rehearsalUnavailable();
              // Both links and the immutable acknowledgment are inside the
              // existing order transaction; any failure rolls everything back.
              await dynamic.recordAcknowledgement(tx, {
                quoteId: shippingQuote.id, orderId: order.id, customerId: customer.id, userId, requestId, now,
              });
            }

            await tx.outboxEvent.create({
              data: {
                topic: "ORDER_CREATED",
                aggregateType: "order",
                aggregateId: order.id,
                deduplicationKey: `order-created:${order.id}`,
                payload: {
                  orderId: order.id,
                  customerId: customer.id,
                  reservationExpiresAt: reservationExpiresAt.toISOString(),
                },
              },
            });

            await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
            await tx.cartCouponIntent.deleteMany({ where: { cartId: cart.id } });
            await tx.cart.update({
              where: { id: cart.id },
              data: { version: { increment: 1 } },
            });

            const response: CheckoutResponse = {
              data: {
                order: {
                  id: order.id,
                  number: order.number,
                  status: "PENDING_PAYMENT",
                  items: orderLines,
                  subtotal: { amount: subtotal.toString(), currency: "IRR" },
                  discount: { amount: discount.toString(), currency: "IRR" },
                  promotions: priced.result.applied.map((a) => ({
                    promotionId: a.promotionId,
                    name: a.name,
                    couponCode: priced.couponCode,
                    discount: {
                      amount: a.itemDiscount.toString(),
                      currency: "IRR" as const,
                    },
                    shippingDiscount: {
                      amount: a.shippingDiscount.toString(),
                      currency: "IRR" as const,
                    },
                  })),
                  shipping: {
                    amount: shippingQuote.amount.toString(),
                    currency: "IRR",
                  },
                  total: {
                    amount: grandTotal.toString(),
                    currency: "IRR",
                  },
                  address,
                  shippingQuote: shippingQuoteContract(shippingQuote),
                  pricePolicyRevision: shippingQuote.pricePolicyRevision,
                  reservationExpiresAt: reservationExpiresAt.toISOString(),
                  createdAt: order.createdAt.toISOString(),
                },
                reservations: reservations.map((reservation) => ({
                  id: reservation.id,
                  variantId: reservation.variantId,
                  quantity: reservation.quantity,
                  expiresAt: reservation.expiresAt.toISOString(),
                })),
              },
            };

            await tx.checkoutIdempotencyRecord.update({
              where: { id: claim.id },
              data: {
                orderId: order.id,
                responseJson: response as Prisma.InputJsonObject,
              },
            });
            await this.auditLog.record(
              {
                action: "order.checkout.created",
                entityType: "order",
                entityId: order.id,
                after: {
                  status: "PENDING_PAYMENT",
                  subtotal: subtotal.toString(),
                  shipping: shippingQuote.amount.toString(),
                  discount: discount.toString(),
                  grandTotal: grandTotal.toString(),
                },
                metadata: {
                  itemCount: orderLines.length,
                  reservationCount: reservations.length,
                  shippingMethod: shippingQuote.methodCode,
                },
                actorId: userId,
                requestId,
              },
              tx,
            );

            return response;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
    });
  }
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function reservationIdempotencyKey(
  customerId: string,
  keyHash: string,
  variantId: string,
  locationId: string,
): string {
  return `checkout:${hash(JSON.stringify([customerId, keyHash, variantId, locationId]))}`;
}

function orderNumber(now: Date): string {
  return `IRY-${now.getTime().toString(36).toUpperCase()}-${randomUUID()
    .replaceAll("-", "")
    .slice(0, 10)
    .toUpperCase()}`;
}
