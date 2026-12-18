import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import type { BaleOperatorPrincipal } from './bale-operator.guard';
import { BaleOperatorOrdersService } from './bale-operator-orders.service';
import { SupportChatController } from './support-chat.controller';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';

it('requires canonical paid proof on each read and keeps delivery snapshots isolated on PostgreSQL', async () => {
  assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
  const prisma = new PrismaService();
  const id = randomUUID().replaceAll('-', '').slice(0, 20);
  const rollback = new Error('rollback synthetic records');
  try {
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
      const operator = { notBefore: new Date(Date.now() - 120_000) } as BaleOperatorPrincipal;
      // Use this same rollback-only transaction for the service's nested snapshot reads.
      const service = new BaleOperatorOrdersService({
        $queryRaw: tx.$queryRaw.bind(tx),
        $transaction: (read: (client: Prisma.TransactionClient) => Promise<unknown>) => read(tx),
      } as unknown as PrismaService);
      const customer = await tx.customer.create({ data: {
        mobile: '+989' + (BigInt('0x' + id) % 1_000_000_000n).toString().padStart(9, '0'),
        firstName: 'کاربر', lastName: 'آزمایشی',
      } });
      const product = await tx.product.create({ data: { name: 'Test fixture', slug: 'panel-' + id, status: 'ACTIVE' } });
      const variant = await tx.productVariant.create({ data: {
        productId: product.id, sku: 'TEST-' + id, skuKey: 'test-' + id, status: 'ACTIVE',
        title: 'now changed', combinationSignature: 'panel-test', costPrice: 1n, salePrice: 999n,
      } });
      const order = await tx.order.create({ data: {
        createdAt: new Date(Date.now() - 60_000), number: 'TEST-' + id, customerId: customer.id, status: 'PAID', subtotal: 24000n,
        discount: 2000n, shipping: 1000n, grandTotal: 23000n, shippingMethod: 'delivery',
        shippingMethodTitle: 'ارسال', shippingPolicyRevision: 'test', pricePolicyRevision: 'test',
        reservationExpiresAt: new Date(Date.now() + 60_000),
        addressSnapshot: { recipient: 'گیرنده', mobile: 'fixture-only', provinceCode: 'TEST',
          city: 'شهر', address: 'نشانی', postalCode: 'test-only' },
        items: { create: { variantId: variant.id, sku: variant.sku, title: 'fixture', productTitle: 'زمان خرید',
          variantTitle: 'مشکی', ordinal: 0, quantity: 2, unitPrice: 12000n, total: 24000n } },
      } });
      const payment = await tx.payment.create({ data: {
        orderId: order.id, provider: 'synthetic', status: 'PAID', amount: 23000n,
        referenceId: 'private-ref-' + id, authority: 'private-authority-' + id, gatewayEnvironment: 'sandbox',
        idempotencyKey: 'panel-fixture-' + id, idempotencyFingerprint: 'a'.repeat(64),
      } });
      const excluded = async () => {
        expect((await service.list(operator, {})).data.items.map(item => item.id)).not.toContain(order.id);
        await expect(service.detail(operator, order.id)).rejects.toMatchObject({ status: 404 });
      };
      await excluded();
      const event = await tx.outboxEvent.create({ data: {
        createdAt: new Date(Date.now() - 30_000), aggregateId: payment.id, aggregateType: 'payment', topic: 'PAYMENT_VERIFIED',
        deduplicationKey: 'panel-test-' + id, payload: {},
      } });
      await tx.outboxEffect.create({ data: { eventId: event.id, kind: 'CUSTOMER_ORDER_PAID', subjectId: order.id } });
      await excluded(); // even a matching outbox event is insufficient for a sandbox payment
      await tx.payment.update({ where: { id: payment.id }, data: { gatewayEnvironment: 'live' } });
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tehran'`;
      const summary = (await service.list(operator, { page: '1' })).data.items.find(item => item.id === order.id);
      expect(summary).toMatchObject({ id: order.id, grandTotalIrr: '23000', itemCount: 2 });
      expect(summary).not.toHaveProperty('customer');
      const detail = await service.detail(operator, order.id);
      expect(detail.data).toMatchObject({ subtotalIrr: '24000', shippingIrr: '1000', discountIrr: '2000',
        items: [{ name: 'زمان خرید', variant: 'مشکی', quantity: 2, unitPriceIrr: '12000', lineTotalIrr: '24000' }] });
      expect(JSON.stringify(detail)).not.toContain('private-');
      await expect(service.detail({ ...operator, notBefore: new Date(Date.now() + 1000) }, order.id))
        .rejects.toMatchObject({ status: 404 });
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'PARTIALLY_REFUNDED', refundedAmount: 1000n } });
      await excluded(); // eligibility is rechecked, never inherited from a list result
      throw rollback;
    }, { timeout: 10_000, isolationLevel: 'RepeatableRead' }).catch(error => {
      if (error !== rollback) throw error;
    });
  } finally { await prisma.$disconnect(); }
});

it('requires contact re-confirmation after a verified account phone change without marking text for forwarding', async () => {
  assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
  const prisma = new PrismaService();
  const rollback = new Error('rollback synthetic contact');
  const digits = (BigInt('0x' + randomUUID().replaceAll('-', '')) % 100_000_000n).toString().padStart(8, '0');
  const initial = '+989' + digits + '1', updated = '+989' + digits + '2';
  for (const key of ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_CONTACT_REQUIRED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED']) {
    vi.stubEnv(key, 'true');
  }
  vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_FORWARDING', 'false');
  try {
    await prisma.$transaction(async tx => {
      const fixture = await tx.user.create({ data: {
        createdAt: new Date(Date.now() - 60_000), mobile: initial, isMobileVerified: true, mobileVerifiedAt: new Date(), status: 'ACTIVE',
      } });
      const principal = { userId: fixture.id } as AuthPrincipalContext;
      const chat = new SupportChatController({
        $queryRaw: tx.$queryRaw.bind(tx),
        $transaction: (fn: (client: Prisma.TransactionClient) => Promise<unknown>) => fn(tx),
      } as unknown as PrismaService);
      const input = { clientKey: randomUUID(), content: 'آزمایشی' };
      const contact = { name: 'مشتری آزمایشی', mobile: initial };
      expect((await chat.messages(principal)).data.contact?.required).toBe(true);
      await chat.append(principal, { ...input, contact });
      expect((await chat.messages(principal)).data.contact?.required).toBe(false);
      await tx.user.update({ where: { id: fixture.id }, data: { mobile: updated, mobileVerifiedAt: new Date() } });
      expect((await chat.messages(principal)).data.contact).toEqual({ required: true, verifiedMobile: updated });
      const next = { ...input, clientKey: randomUUID() };
      await expect(chat.append(principal, next)).rejects.toMatchObject({ status: 400 });
      await expect(chat.append(principal, { ...next, contact })).rejects.toMatchObject({ status: 400 });
      await chat.append(principal, { ...next, contact: { ...contact, mobile: updated } });
      expect((await chat.messages(principal)).data.contact).toEqual({ required: false, verifiedMobile: updated });
      const rows = await tx.$queryRaw<{ route: string | null }[]>`
        SELECT m."baleTextRoutingVersion" AS route FROM "SupportChatMessage" m
        INNER JOIN "SupportConversation" c ON c."id" = m."conversationId"
        WHERE c."ownerId" = ${fixture.id} AND c."contactMobile" = ${updated}`;
      expect(rows).toEqual([{ route: null }, { route: null }]);
      throw rollback;
    }).catch(error => { if (error !== rollback) throw error; });
  } finally { vi.unstubAllEnvs(); await prisma.$disconnect(); }
});
