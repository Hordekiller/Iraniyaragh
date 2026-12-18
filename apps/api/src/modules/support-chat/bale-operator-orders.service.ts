import { BadRequestException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, type FulfillmentStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { BaleOperatorPrincipal } from './bale-operator.guard';

type PaidRow = {
  id: string; number: string; status: 'PAID'; paidAt: Date; grandTotal: bigint;
  shippingMethod: string; shippingMethodTitle: string; fulfillmentStatus: FulfillmentStatus | null;
  itemCount: bigint; refundedAmount: bigint;
};

const pageSize = 20;
const horizon = 30 * 24 * 60 * 60 * 1000;

function pageNumber(query: Record<string, unknown>) {
  if (Object.keys(query).length === 0) return 1;
  if (Object.keys(query).length !== 1 || typeof query.page !== 'string' || !/^[1-9]\d{0,3}$/u.test(query.page)) {
    throw new BadRequestException();
  }
  return Number(query.page);
}

// List and detail must independently re-check the SAME live payment proof.
// Multiple deliveries of an outbox event do not duplicate a sale. Never select
// credentials, gateway references, staff notes, or a customer profile on list.
function paidOrders(notBefore: Date, orderId?: string) {
  const recent = new Date(Date.now() - horizon);
  return Prisma.sql`
    SELECT o."id", o."number", o."status", o."grandTotal", o."shippingMethod", o."shippingMethodTitle",
      p."refundedAmount", f."status" AS "fulfillmentStatus", proof."createdAt" AS "paidAt",
      (SELECT sum(i."quantity") FROM "OrderItem" i WHERE i."orderId" = o."id") AS "itemCount"
    FROM "Order" o
    JOIN "Payment" p ON p."orderId" = o."id"
    JOIN LATERAL (
      SELECT v."createdAt"
      FROM "OutboxEvent" v JOIN "OutboxEffect" e ON e."eventId" = v."id"
      WHERE v."aggregateType" = 'payment' AND v."aggregateId" = p."id" AND v."topic" = 'PAYMENT_VERIFIED'
        AND e."kind" = 'CUSTOMER_ORDER_PAID' AND e."subjectId" = o."id"
        AND e."status" IN ('PENDING','COMPLETED','FAILED')
      ORDER BY v."createdAt", v."id" LIMIT 1
    ) proof ON true
    LEFT JOIN "Fulfillment" f ON f."orderId" = o."id"
    WHERE o."status" = 'PAID' AND o."createdAt" >= (${notBefore}::timestamptz AT TIME ZONE 'UTC')
      AND proof."createdAt" >= o."createdAt" AND proof."createdAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      AND (proof."createdAt" >= (${recent}::timestamptz AT TIME ZONE 'UTC')
           OR f."status" IN ('PENDING','PROCESSING','READY_TO_SHIP'))
      AND (f."status" IS NULL OR f."status" NOT IN ('RETURNED','CANCELLED'))
      AND p."status" = 'PAID' AND p."gatewayEnvironment" = 'live' AND p."amount" = o."grandTotal"
      AND o."grandTotal" > 0 AND o."discount" >= 0 AND o."shipping" >= 0
      AND o."grandTotal" = o."subtotal" + o."shipping" - o."discount"
      AND p."refundedAmount" = 0 AND btrim(p."authority") <> '' AND btrim(p."referenceId") <> ''
      AND EXISTS (SELECT 1 FROM "OrderItem" i WHERE i."orderId" = o."id")
      AND NOT EXISTS (SELECT 1 FROM "DoorOrder" d WHERE d."id" = o."id")
      AND NOT EXISTS (SELECT 1 FROM "OrderReturn" r WHERE r."orderId" = o."id")
      AND NOT EXISTS (SELECT 1 FROM "Refund" r WHERE r."paymentId" = p."id")
      AND NOT EXISTS (SELECT 1 FROM "Payment" alt WHERE alt."orderId" = o."id" AND alt."id" <> p."id"
                      AND alt."status" IN ('PAID','REFUNDED','PARTIALLY_REFUNDED'))
      ${orderId ? Prisma.sql`AND o."id" = ${orderId}` : Prisma.empty}
    ORDER BY proof."createdAt" DESC, o."id" DESC`;
}

function summary(row: PaidRow) {
  const itemCount = Number(row.itemCount);
  if (!Number.isSafeInteger(itemCount) || itemCount < 1) throw new ServiceUnavailableException();
  return {
    id: row.id, orderNumber: row.number, status: row.status, paidAt: row.paidAt.toISOString(),
    grandTotalIrr: row.grandTotal.toString(), shippingMethod: row.shippingMethodTitle || null,
    shippingMethodCode: row.shippingMethod.toLowerCase(), fulfillmentStatus: row.fulfillmentStatus, itemCount,
  };
}

function text(value: unknown) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069\u200E\u200F]/gu, ' ').trim() || null : null;
}

function recipient(value: Prisma.JsonValue, pickup: boolean) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return null;
  const destination = [value.provinceCode, value.city, value.address].map(text);
  return {
    name: text(value.recipient), phone: text(value.mobile),
    address: !pickup && destination.every(Boolean) ? destination.join('، ') : null,
    postalCode: pickup ? null : text(value.postalCode),
  };
}

@Injectable()
export class BaleOperatorOrdersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(operator: BaleOperatorPrincipal, query: Record<string, unknown>) {
    const page = pageNumber(query);
    try {
      const rows = await this.prisma.$queryRaw<PaidRow[]>`
        ${paidOrders(operator.notBefore)} LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}`;
      return { data: { page, hasMore: rows.length > pageSize, items: rows.slice(0, pageSize).map(summary) } };
    } catch { throw new ServiceUnavailableException(); }
  }

  async detail(operator: BaleOperatorPrincipal, id: string) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/u.test(id)) throw new NotFoundException();
    // Keep payment proof, item snapshots and the fulfillment address in a
    // consistent read snapshot, including when a refund is recorded concurrently.
    const result = await this.prisma.$transaction(async tx => {
      const [proof] = await tx.$queryRaw<PaidRow[]>`${paidOrders(operator.notBefore, id)} LIMIT 1`;
      if (!proof || proof.id !== id) return null;
      const order = await tx.order.findUnique({
        where: { id },
        select: {
          subtotal: true, discount: true, shipping: true, addressSnapshot: true,
          customer: { select: { firstName: true, lastName: true, mobile: true } },
          shipment: { select: { trackingCode: true, carrier: true, dispatchedAt: true } },
          invoiceDocument: { select: { number: true, publication: { select: { isPublished: true } } } },
          items: { orderBy: { ordinal: 'asc' }, select: {
            productTitle: true, variantTitle: true, sku: true, quantity: true, unitPrice: true, total: true,
          } },
        },
      });
      if (!order?.items.length || order.items.some(item => !item.productTitle.trim() || item.quantity <= 0 ||
          item.unitPrice < 0n || item.total < 0n || item.total !== item.unitPrice * BigInt(item.quantity)) ||
          order.items.reduce((sum, item) => sum + item.total, 0n) !== order.subtotal) return null;
      const pickup = proof.shippingMethod.toLowerCase() === 'pickup';
      const invoice = order.invoiceDocument;
      const { firstName, lastName, mobile } = order.customer;
      return {
        ...summary(proof), subtotalIrr: order.subtotal.toString(), shippingIrr: order.shipping.toString(),
        discountIrr: order.discount.toString(), refundedAmountIrr: proof.refundedAmount.toString(),
        refundStatus: null, // both refunded payments and recorded claims are ineligible
        customer: { name: [text(firstName), text(lastName)].filter(Boolean).join(' ') || null, phone: text(mobile) },
        recipient: recipient(order.addressSnapshot, pickup),
        trackingCode: pickup ? null : text(order.shipment?.trackingCode),
        carrier: pickup ? null : text(order.shipment?.carrier),
        dispatchedAt: pickup ? null : order.shipment?.dispatchedAt.toISOString() ?? null,
        invoiceNumber: invoice?.number ?? null, invoicePublished: invoice ? invoice.publication?.isPublished ?? false : null,
        items: order.items.map(item => ({
          name: item.productTitle, variant: item.variantTitle, sku: item.sku, quantity: item.quantity,
          unitPriceIrr: item.unitPrice.toString(), lineTotalIrr: item.total.toString(),
        })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 3500 })
      .catch(() => { throw new ServiceUnavailableException(); });
    if (!result) throw new NotFoundException();
    return { data: result };
  }
}
