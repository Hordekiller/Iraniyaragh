/** Synthetic only: no mounted route, payment, carrier IO, or actual notice policy. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ConflictException } from '@nestjs/common';
import { Prisma, type ShippingQuote } from '@prisma/client';
import type { CheckoutAddress } from '@iranyaragh/contracts';
import { beforeAll, afterAll, afterEach, expect, it, vi } from 'vitest';
import { isShippingQuoteV2, matchesShippingNoticeAcknowledgementV2, parseCheckoutRequestV2,
  type ShippingQuoteV2, type ShippingNoticeAcknowledgementV2 } from '../../../packages/contracts/src/shipping-quote-v2';
import { assertIsolatedTestDatabase } from '../src/test/database-url.guard';
import { PrismaService } from '../src/database/prisma.service';
import { CheckoutService } from '../src/modules/orders/checkout.service';
import { AuditLogService } from '../src/modules/audit/audit-log.service';
import { normalizeCheckoutAddress } from '../src/modules/orders/checkout-address';
import { ConfiguredShippingQuoteAdapter } from '../src/modules/orders/configured-shipping-quote.adapter';
import { type ShippingQuotePort, shippingQuoteContract } from '../src/modules/orders/shipping-quote.port';
import { writeDynamicShippingQuoteCandidateInTransaction, revalidateDynamicShippingQuoteCandidate, writeDynamicShippingQuoteCandidate } from '../src/modules/orders/dynamic-shipping-quote-writer';
import { seedShippingDynamicFixture } from './shipping-dynamic-synthetic-fixture';

const prisma = new PrismaService();
const capability = { quoteContractVersion: 2, noticeFormatVersion: 1 };
const fail = () => new ConflictException({ code: 'SHIPPING_QUOTE_CHANGED' });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function project(quote: ShippingQuote): ShippingQuoteV2 {
  const net = quote.amount - (quote.shippingDiscount ?? 0n);
  const item = quote.promotionDiscount - (quote.shippingDiscount ?? 0n);
  const commitment = net === 0n ? 'FREE_GUARANTEED' : 'STANDARD';
  const noticeBody = { policyRevision: 'synthetic-notice-v1-' + commitment, locale: 'fa-IR' as const,
    title: 'آزمایش داخلی', body: commitment === 'FREE_GUARANTEED' ? 'ارسال این سفارش آزمایشی رایگان است.' : 'این مبلغ آزمایشی و برآوردی است.',
    ackRequired: true, purpose: 'QUOTE_NOTICE_ONLY' as const };
  const money = (amount: bigint) => ({ amount: amount.toString(), currency: 'IRR' as const });
  const out = { ...shippingQuoteContract(quote), contractVersion: 2, pricingMode: 'ESTIMATED', customerCommitment: commitment,
    promotionDiscount: money(quote.promotionDiscount), shippingDiscount: money(quote.shippingDiscount ?? 0n), itemDiscount: money(item),
    netShippingAmount: money(net), payableAmount: money(quote.subtotal - item + net), notice: { ...noticeBody, policySha256: digest(noticeBody) } };
  if (!isShippingQuoteV2(out, money(quote.subtotal))) throw fail();
  return out;
}
function acknowledgement(quote: ShippingQuoteV2): ShippingNoticeAcknowledgementV2 {
  return { policyRevision: quote.notice.policyRevision, policySha256: quote.notice.policySha256, purpose: 'QUOTE_NOTICE_ONLY', accepted: true };
}
async function issue(userId: string, address: CheckoutAddress) {
  return prisma.$transaction(async tx => {
    const q = await writeDynamicShippingQuoteCandidateInTransaction(tx, { userId, address, capability });
    const evidence = await tx.shippingQuoteEvidence.findUniqueOrThrow({ where: { quoteId: q.id } });
    const { notice: n, customerCommitment } = project(q);
    await tx.$executeRaw`INSERT INTO "ShippingQuoteNoticeEvidence" ("quoteEvidenceId","pricingMode","customerCommitment","policyRevision","policySha256","locale","title","body","purpose","ackRequired")
      VALUES (${evidence.id},'ESTIMATED',${customerCommitment},${n.policyRevision},${n.policySha256},${n.locale},${n.title},${n.body},${n.purpose},true)`;
    return project(q);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
function port(ack: ShippingNoticeAcknowledgementV2 | undefined): ShippingQuotePort {
  return {
    previewForUser: async () => { throw fail(); },
    dynamicCheckoutRehearsal: {
      acknowledgementFingerprint: digest([2, ack ?? null]),
      async recordAcknowledgement(tx, input) {
        const count = await tx.$executeRaw`UPDATE "ShippingQuoteNoticeEvidence" SET "acknowledgedAt"=(SELECT "consumedAt" FROM "ShippingQuote" WHERE id=${input.quoteId} AND "orderId"=${input.orderId}), "ackActorId"=${input.userId}, "ackRequestId"=${input.requestId}
          WHERE "quoteEvidenceId"=(SELECT id FROM "ShippingQuoteEvidence" WHERE "quoteId"=${input.quoteId} AND "orderId"=${input.orderId}) AND "acknowledgedAt" IS NULL`;
        if (count !== 1) throw fail();
      }
    },
    async requireValidQuote(tx, input) {
      const q = await revalidateDynamicShippingQuoteCandidate(tx, { ...input, capability });
      const v2 = project(q);
      const [n] = await tx.$queryRaw<(ShippingQuoteV2['notice'] & { customerCommitment: string; pricingMode: string; acknowledgedAt: Date | null })[]>`
        SELECT n.* FROM "ShippingQuoteNoticeEvidence" n JOIN "ShippingQuoteEvidence" e ON e.id=n."quoteEvidenceId" WHERE e."quoteId"=${q.id}`;
      if (!n || n.acknowledgedAt || n.customerCommitment !== v2.customerCommitment || n.pricingMode !== 'ESTIMATED' ||
        Object.entries(v2.notice).some(([key,value]) => n[key as keyof typeof n] !== value) || !matchesShippingNoticeAcknowledgementV2(v2,ack)) throw fail();
      return q;
    }
  };
}

beforeAll(async () => {
  const guard=assertIsolatedTestDatabase({ databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV });
  const url=new URL(guard.databaseUrl);
  if(guard.databaseName!=='shipping_dynamic_consumption_test'||url.hostname!=='127.0.0.1'||!url.port||process.env.SHIPPING_DYNAMIC_CONSUMPTION_TEST!=='1'||
    (url.searchParams.get('schema')??'public')!=='public') throw Error('Refuse fixture writes');
  await prisma.$connect();
  const [db]=await prisma.$queryRaw<{name:string;host:string}[]>`SELECT current_database() AS name, host(inet_server_addr()) AS host`;
  if(db.name!==guard.databaseName||db.host!=='127.0.0.1'||(await prisma.user.count())!==0||(await prisma.order.count())!==0)throw Error('Refuse non-fresh DB');
  for(const statement of readFileSync('../../docs/shipping-notice-evidence-v2.sql.example','utf8').split('-- @statement')){
    await prisma.$executeRawUnsafe(statement);
  }
});
afterAll(async()=>prisma.$disconnect());
afterEach(()=>vi.unstubAllEnvs());

it('requires exact immutable acknowledgement, atomically consumes free and standard estimates, and rolls back failed acknowledgement',async()=>{
  const f = await seedShippingDynamicFixture(prisma);
  vi.stubEnv('SHIPPING_V2_DYNAMIC_ENABLED','true'); vi.stubEnv('SHIPPING_V2_DYNAMIC_METHOD_CODE',f.method.code);
  vi.stubEnv('SHIPPING_V2_ORIGIN_PROVINCE_ID','province-a'); vi.stubEnv('SHIPPING_V2_ORIGIN_CITY_ID','origin-a');
  vi.stubEnv('SHIPPING_V2_COMMERCIAL_POLICY_REVISION',f.commercialPolicyRevision); vi.stubEnv('SHIPPING_V2_APPROVED_TARIFF_REVISION_IDS',f.tariff.id);
  const warehouse=await prisma.warehouse.create({data:{code:'SYNTHETIC-WH',name:'Synthetic fixture'}});
  const location=await prisma.warehouseLocation.create({data:{warehouseId:warehouse.id,code:'A',name:'Synthetic location'}});
  await prisma.inventoryBalance.create({data:{warehouseId:warehouse.id,locationId:location.id,variantId:f.variant.id,onHand:10,available:10}});
  const audit=new AuditLogService(prisma);
  const submit=async(q: ShippingQuoteV2,ack:unknown,key:string)=>{
    const parsed=parseCheckoutRequestV2({quoteContractVersion:2,address:f.address,shippingQuoteId:q.quoteId,...(ack===undefined?{}:{noticeAcknowledgement:ack})},value=>normalizeCheckoutAddress(value as CheckoutAddress));
    if(!parsed)throw fail();
    return new CheckoutService(prisma,audit,port(parsed.noticeAcknowledgement)).createForUser(f.user.id,parsed,key,'synthetic-request');
  };
  const free=await issue(f.user.id,f.address);
  expect(free).toMatchObject({ customerCommitment:'FREE_GUARANTEED',netShippingAmount:{amount:'0'},payableAmount:{amount:'4000'} });
  await expect(submit(free,undefined,'missing')).rejects.toThrow();
  await expect(submit(free,{...acknowledgement(free),policySha256:'c'.repeat(64)},'wrong')).rejects.toThrow();
  await expect(new CheckoutService(prisma,audit,new ConfiguredShippingQuoteAdapter(prisma)).createForUser(f.user.id,{address:f.address,shippingQuoteId:free.quoteId},'legacy-test','legacy-request')).rejects.toThrow();
  const bare=project(await writeDynamicShippingQuoteCandidate(prisma,{userId:f.user.id,address:f.address,capability}));
  await expect(submit(bare,acknowledgement(bare),'bare')).rejects.toThrow();
  expect(await prisma.order.count()).toBe(0);
  const first=await submit(free,acknowledgement(free),'free-accepted');
  const firstOrder=await prisma.order.findFirstOrThrow();
  expect(firstOrder).toMatchObject({grandTotal:4000n});
  expect((await prisma.shippingQuoteEvidence.findUniqueOrThrow({where:{quoteId:free.quoteId}})).orderId).toBe(firstOrder.id);
  expect(await submit(free,acknowledgement(free),'free-accepted')).toEqual(first);
  await expect(submit(free,{...acknowledgement(free),policySha256:'c'.repeat(64)},'free-accepted')).rejects.toThrow();
  await expect(prisma.$executeRaw`UPDATE "ShippingQuoteNoticeEvidence" SET title='tampered' WHERE "acknowledgedAt" IS NOT NULL`).rejects.toThrow();
  expect(await prisma.order.count()).toBe(1);
  await prisma.promotion.update({where:{id:f.promotion.id},data:{isActive:false}});
  await prisma.cart.update({where:{id:f.cart.id},data:{version:{increment:1},items:{create:{variantId:f.variant.id,quantity:2}}}});
  const standard=await issue(f.user.id,f.address);
  expect(standard).toMatchObject({customerCommitment:'STANDARD',netShippingAmount:{amount:'2500'},payableAmount:{amount:'6500'}});
  await prisma.$executeRawUnsafe("CREATE FUNCTION synthetic_reject_ack() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END; $$");
  await prisma.$executeRawUnsafe('CREATE TRIGGER synthetic_reject_ack_trigger BEFORE UPDATE OF "acknowledgedAt" ON "ShippingQuoteNoticeEvidence" FOR EACH ROW EXECUTE FUNCTION synthetic_reject_ack()');
  await expect(submit(standard,acknowledgement(standard),'standard-accepted')).rejects.toThrow();
  expect(await prisma.order.count()).toBe(1);
  expect(await prisma.shippingQuote.findUniqueOrThrow({where:{id:standard.quoteId}})).toMatchObject({consumedAt:null,orderId:null});
  expect(await prisma.shippingQuoteEvidence.findUniqueOrThrow({where:{quoteId:standard.quoteId}})).toMatchObject({orderId:null});
  await prisma.$executeRawUnsafe('DROP TRIGGER synthetic_reject_ack_trigger ON "ShippingQuoteNoticeEvidence"');
  await submit(standard,acknowledgement(standard),'standard-accepted');
  expect(await prisma.order.count()).toBe(2);
  const [record]=await prisma.$queryRaw<{n:bigint}[]>`SELECT count(*) AS n FROM "ShippingQuoteNoticeEvidence" WHERE "acknowledgedAt" IS NOT NULL AND "ackActorId"=${f.user.id}`;
  expect(record.n).toBe(2n);
  expect(await prisma.payment.count()).toBe(0); expect(await prisma.invoiceDocument.count()).toBe(0); expect(await prisma.shipment.count()).toBe(0);
});
