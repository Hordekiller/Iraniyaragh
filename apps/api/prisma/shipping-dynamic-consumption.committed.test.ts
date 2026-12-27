/** Synthetic only: no mounted route, payment, or carrier IO. Tests migrated notice evidence with explicitly opted-in fixture policy. */
import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { CheckoutAddress } from '@iranyaragh/contracts';
import { beforeAll, afterAll, afterEach, expect, it, vi } from 'vitest';
import { isShippingQuoteV2, parseCheckoutRequestV2,
  type ShippingQuoteV2, type ShippingNoticeAcknowledgementV2 } from '../../../packages/contracts/src/shipping-quote-v2';
import { assertIsolatedTestDatabase } from '../src/test/database-url.guard';
import { PrismaService } from '../src/database/prisma.service';
import { CheckoutService } from '../src/modules/orders/checkout.service';
import { AuditLogService } from '../src/modules/audit/audit-log.service';
import { normalizeCheckoutAddress } from '../src/modules/orders/checkout-address';
import { ConfiguredShippingQuoteAdapter } from '../src/modules/orders/configured-shipping-quote.adapter';
import { type ShippingQuotePort } from '../src/modules/orders/shipping-quote.port';
import { writeDynamicShippingQuoteCandidate } from '../src/modules/orders/dynamic-shipping-quote-writer';
import { issueDynamicShippingQuoteWithNotice, projectCommissionedDynamicShippingQuote, recordDynamicShippingNoticeAcknowledgement, requireDynamicShippingQuoteWithNotice, SHIPPING_NOTICE_APPROVAL_SHA256 } from '../src/modules/orders/dynamic-shipping-notice';
import { seedShippingDynamicFixture } from './shipping-dynamic-synthetic-fixture';

const prisma = new PrismaService();
const capability = { quoteContractVersion: 2, noticeFormatVersion: 1 };
const fail = () => new ConflictException({ code: 'SHIPPING_QUOTE_CHANGED' });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function acknowledgement(quote: ShippingQuoteV2): ShippingNoticeAcknowledgementV2 {
  return { policyRevision: quote.notice.policyRevision, policySha256: quote.notice.policySha256, purpose: 'QUOTE_NOTICE_ONLY', accepted: true };
}
async function issue(userId: string, address: CheckoutAddress) {
  const quote = await issueDynamicShippingQuoteWithNotice(prisma, { userId, address, capability });
  return quote;
}
function port(ack: ShippingNoticeAcknowledgementV2 | undefined): ShippingQuotePort {
  return {
    previewForUser: async () => { throw fail(); },
    dynamicCheckoutRehearsal: {
      acknowledgementFingerprint: digest([2, ack ?? null]),
      async recordAcknowledgement(tx, input) {
        await recordDynamicShippingNoticeAcknowledgement(tx, { ...input, acknowledgement: ack });
      }
    },
    async requireValidQuote(tx, input) {
      return requireDynamicShippingQuoteWithNotice(tx, { ...input, capability, acknowledgement: ack });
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
  if (await prisma.shippingQuoteNoticeEvidence.count() !== 0) throw Error('Refuse non-fresh notice DB');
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
  await expect(issue(f.user.id, f.address)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
  vi.stubEnv('SHIPPING_V2_NOTICE_EVIDENCE_ENABLED', 'true');
  vi.stubEnv('SHIPPING_V2_NOTICE_APPROVAL_SHA256', 'a'.repeat(64));
  await expect(issue(f.user.id, f.address)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
  expect(await prisma.shippingQuote.count()).toBe(0);
  vi.stubEnv('SHIPPING_V2_NOTICE_APPROVAL_SHA256', SHIPPING_NOTICE_APPROVAL_SHA256);
  const free=await issue(f.user.id,f.address);
  expect(isShippingQuoteV2(free, { amount: '4000', currency: 'IRR' })).toBe(true);
  expect(free.notice.body).toContain('مبلغ اضافی از شما دریافت نخواهد شد');
  expect(free).toMatchObject({ customerCommitment:'FREE_GUARANTEED',netShippingAmount:{amount:'0'},payableAmount:{amount:'4000'} });
  await expect(submit(free,undefined,'missing')).rejects.toThrow();
  await expect(submit(free,{...acknowledgement(free),policySha256:'c'.repeat(64)},'wrong')).rejects.toThrow();
  await expect(submit(free,{...acknowledgement(free),additionalChargeConsent:true},'extra-consent')).rejects.toThrow();
  await expect(new CheckoutService(prisma,audit,new ConfiguredShippingQuoteAdapter(prisma)).createForUser(f.user.id,{address:f.address,shippingQuoteId:free.quoteId},'legacy-test','legacy-request')).rejects.toThrow();
  const bare=projectCommissionedDynamicShippingQuote(await writeDynamicShippingQuoteCandidate(prisma,{userId:f.user.id,address:f.address,capability}));
  await expect(submit(bare,acknowledgement(bare),'bare')).rejects.toThrow();
  expect(await prisma.order.count()).toBe(0);
  await expect(prisma.shippingQuoteNoticeEvidence.deleteMany({ where: { quoteEvidence: { quoteId: free.quoteId } } })).rejects.toThrow();
  const disposable = await issue(f.user.id, f.address);
  const disposableEvidence = await prisma.shippingQuoteEvidence.findUniqueOrThrow({ where: { quoteId: disposable.quoteId } });
  await prisma.shippingQuote.delete({ where: { id: disposable.quoteId } });
  expect(await prisma.shippingQuoteNoticeEvidence.findUnique({ where: { quoteEvidenceId: disposableEvidence.id } })).toBeNull();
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
  expect(isShippingQuoteV2(standard, { amount: '4000', currency: 'IRR' })).toBe(true);
  expect(standard.notice.body).toContain('پیش از دریافت هرگونه مبلغ اضافی');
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
