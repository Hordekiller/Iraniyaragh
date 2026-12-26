import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { ShippingTariffDraftService } from './shipping-tariff-draft.service';
import { AuditLogService } from '../audit/audit-log.service';

type Header = Prisma.ShippingTariffRevisionUncheckedCreateInput;
type Fixture = { tx: Prisma.TransactionClient; header: Header; insertChildren: (options?: { skipDestination?: boolean; upper?: bigint; rate?: bigint; province?: string; city?: string }) => Promise<void>; seal: (override?: Partial<Header>) => Promise<unknown> };

// All measured fixtures are inside transactions rolled back on completion.
// This preserves the canonical geography and immutable evidence of other tests.
describe.sequential('Normalized shipping tariff persistence in PostgreSQL', () => {
  const prisma = new PrismaService();
  const rollback = new Error('rollback tariff fixture');
  let connected = false;
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect(); connected = true;
  });
  afterAll(async () => { if (connected) await prisma.$disconnect(); });

  function withFixture(run: (fixture: Fixture) => Promise<void>) {
    const suffix = randomUUID().replaceAll('-', '');
    return prisma.$transaction(async tx => {
      const actorId = `tariff-fixture-${suffix}`;
      await tx.user.create({ data: { id: actorId, email: `${suffix}@example.test`, status: 'ACTIVE', isEmailVerified: true, emailVerifiedAt: new Date(), createdAt: new Date(Date.now() - 60_000) } });
      const method = await tx.shippingMethod.create({ data: { code: `tariff-${suffix}`, title: 'Fixed fixture', amount: 1234n, policyRevision: `fixed-${suffix}`, isActive: false } });
      const previous = await tx.deliveryGeographyRevision.findFirst({ orderBy: { version: 'desc' } });
      const geography = await tx.deliveryGeographyRevision.create({ data: { version: (previous?.version ?? 0) + 1, sourceUrl: 'https://example.test/geography', provinces: [
        { id: 'a', code: 'A', name: 'A', cities: [{ id: 'origin', name: 'Origin' }, { id: 'local', name: 'Local' }] },
        { id: 'b', code: 'B', name: 'B', cities: [{ id: 'far', name: 'Far' }] },
      ] } });
      const [fingerprint] = await tx.$queryRaw<{ digest: string }[]>`SELECT encode(sha256(convert_to(jsonb_build_array("sourceUrl", "provinces")::text, 'UTF8')), 'hex') AS digest FROM "DeliveryGeographyRevision" WHERE "version" = ${geography.version}`;
      const box = await tx.shippingPackageRevision.create({ data: { code: `box-${suffix}`, revision: 1, status: 'APPROVED', title: 'Measured fixture', emptyWeightGrams: 100,
        innerLengthMm: 200, innerWidthMm: 100, innerHeightMm: 100, outerLengthMm: 210, outerWidthMm: 110, outerHeightMm: 110,
        maxGrossWeightGrams: 15000, allowedClasses: ['STANDARD', 'LONG'], protectsFragile: false, costRial: 50n,
        measuredAt: new Date('2026-01-01T10:00:00Z'), reason: 'Measured fixture', actorId, requestId: 'fixture' } });
      const header: Header = { id: `policy-${suffix}`, shippingMethodId: method.id, shippingMethodPolicyRevision: method.policyRevision, packageRevisionId: box.id, packageCode: box.code,
        geographyVersion: geography.version, geographySnapshotSha256: fingerprint.digest, originProvinceId: 'a', originCityId: 'origin', revision: 1, status: 'APPROVED',
        sourceReference: 'fixture-source', approvalReference: 'fixture-approval', startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2027-01-01T00:00:00Z'),
        allowedClasses: ['STANDARD'], maxOuterLengthMm: 250, maxOuterWidthMm: 150, maxOuterHeightMm: 150, maxGrossWeightGrams: 10000n,
        minChargeableWeightGrams: 100n, maxChargeableWeightGrams: 10000n, maxQuoteAmountRial: 10000n, ratingBasis: 'ACTUAL_ONLY', volumetricDivisorCm3PerKg: null,
        billingRounding: 'CEIL_TO_INCREMENT', billingIncrementGrams: 100, reason: 'Fixture evidence', actorId, requestId: 'fixture' };
      const tariffRevisionId = header.id!;
      const insertChildren: Fixture['insertChildren'] = async (options = {}) => {
        await tx.shippingTariffZone.create({ data: { tariffRevisionId, code: 'near', formula: 'TIER_TOTAL', baseRateRial: null } });
        if (!options.skipDestination) await tx.shippingTariffDestination.create({ data: { tariffRevisionId, zoneCode: 'near', provinceId: options.province ?? 'a', cityId: options.city ?? 'local' } });
        await tx.shippingTariffTier.create({ data: { tariffRevisionId, zoneCode: 'near', upperInclusiveGrams: options.upper ?? 10000n, rateRial: options.rate ?? 1000n } });
        await tx.shippingTariffCharge.createMany({ data: [
          { tariffRevisionId, key: 'PACKAGING', treatment: 'SEPARATE', amountRial: 100n, approvalReference: 'fixture-fee' },
          { tariffRevisionId, key: 'INSURANCE', treatment: 'CARRIER_INCLUDED', amountRial: null, approvalReference: 'fixture-included' },
        ] });
      };
      await run({ tx, header, insertChildren, seal: (override = {}) => tx.shippingTariffRevision.create({ data: { ...header, ...override } }) });
      throw rollback;
    });
  }
  it('accepts child-before-header tracked draft, checks deferred references, preserves fixed rate, and rolls back fixtures', async () => {
    let tariffId = '';
    await expect(withFixture(async ({ tx, header, insertChildren, seal }) => {
      tariffId = header.id!;
      await insertChildren(); await seal({ status:'DRAFT', approvalReference:null, commandKeyHash:'e'.repeat(64), commandFingerprint:'f'.repeat(64) });
      // Force deferred FK checks now instead of assuming rollback validated them.
      await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      const stored = await tx.shippingTariffRevision.findUniqueOrThrow({ where: { id: tariffId }, include: { zones: { include: { destinations: true, tiers: true } }, charges: true } });
      expect(stored).toMatchObject({ status: 'DRAFT', ratingBasis: 'ACTUAL_ONLY', maxQuoteAmountRial: 10000n });
      expect(stored.zones[0].tiers).toHaveLength(1);
      expect(stored.charges).toHaveLength(2);
      expect((await tx.shippingMethod.findUniqueOrThrow({ where: { id: header.shippingMethodId } })).amount).toBe(1234n);
    })).rejects.toBe(rollback);
    expect(await prisma.shippingTariffRevision.count({ where: { id: tariffId } })).toBe(0);
    expect(await prisma.shippingTariffZone.count({ where: { tariffRevisionId: tariffId } })).toBe(0);
  });
  it('rejects untracked approval or retirement now that an immutable independent command is mandatory', async () => {
    for (const status of ['APPROVED','RETIRED'] as const) {
      await expect(withFixture(async ({tx,insertChildren,seal}) => {
        await insertChildren(); await seal({status});
        await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      })).rejects.toMatchObject({code:'P2010',meta:{code:'23514'}});
    }
  });
  it('allows tracked DRAFT only and rejects malformed or approval command provenance', async () => {
    const key='a'.repeat(64), fingerprint='b'.repeat(64);
    await expect(withFixture(async ({ tx, header, insertChildren, seal }) => {
      await insertChildren(); await seal({status:'DRAFT',approvalReference:null,commandKeyHash:key,commandFingerprint:fingerprint});
      const row=await tx.shippingTariffRevision.findUniqueOrThrow({where:{id:header.id!}});
      expect(row).toMatchObject({status:'DRAFT',approvalReference:null,commandKeyHash:key,commandFingerprint:fingerprint});
      await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    })).rejects.toBe(rollback);
    await expect(withFixture(async ({insertChildren,seal})=>{
      await insertChildren();await seal({commandKeyHash:key,commandFingerprint:fingerprint});
    })).rejects.toThrow();
    await expect(withFixture(async ({insertChildren,seal})=>{
      await insertChildren();await seal({status:'DRAFT',approvalReference:null,commandKeyHash:key,commandFingerprint:null});
    })).rejects.toThrow();
  });
  it('runs real draft SQL and audit in rollback-only PostgreSQL fixture; replay and latest head are exact', async () => {
    await expect(withFixture(async ({tx,header})=>{
      const method=await tx.shippingMethod.findUniqueOrThrow({where:{id:header.shippingMethodId}});
      // The service joins the real isolated fixture transaction rather than
      // committing permanent immutable test records. Concurrent committed
      // requests are exercised by the separate CI acceptance scenario.
      const adapter={
        shippingMethod:tx.shippingMethod,shippingTariffRevision:tx.shippingTariffRevision,
        $queryRaw:tx.$queryRaw.bind(tx),
        $transaction:async(operation:(client:Prisma.TransactionClient)=>Promise<unknown>)=>{
          await tx.$executeRaw`SET CONSTRAINTS "ShippingTariffZone_tariffRevisionId_fkey","ShippingTariffCharge_tariffRevisionId_fkey" DEFERRED`;
          return operation(tx);
        },
      } as unknown as PrismaService;
      const service=new ShippingTariffDraftService(adapter,new AuditLogService(prisma));
      const input={methodCode:method.code,packageCode:header.packageCode,originProvinceId:header.originProvinceId,originCityId:header.originCityId,
        expectedRevision:null,expectedMethodPolicyRevision:header.shippingMethodPolicyRevision,expectedPackageRevisionId:header.packageRevisionId,
        expectedGeographyVersion:header.geographyVersion,expectedGeographySnapshotSha256:header.geographySnapshotSha256,sourceReference:'private-test-source',
        startsAt:'2026-01-01T00:00:00.000Z',endsAt:'2027-01-01T00:00:00.000Z',allowedClasses:['STANDARD'],maxOuterLengthMm:250,maxOuterWidthMm:150,maxOuterHeightMm:150,
        maxGrossWeightGrams:'10000',minChargeableWeightGrams:'100',maxChargeableWeightGrams:'10000',maxQuoteAmountRial:'10000',ratingBasis:'ACTUAL_ONLY',volumetricDivisorCm3PerKg:null,billingIncrementGrams:100,
        zones:[{code:'near',formula:'TIER_TOTAL',baseRateRial:null,destinations:[{provinceId:'a',cityId:'local'}],tiers:[{upperInclusiveGrams:'10000',rateRial:'1000'}]}],
        charges:[{key:'PACKAGING',treatment:'SEPARATE',amountRial:'100',approvalReference:'private-fee'}],reason:'fixture'};
      const context={actorId:header.actorId,requestId:'draft-request',idempotencyKey:'draft-test'};
      const first=await service.draft(input,context);
      expect(first.data.tariff).toMatchObject({status:'DRAFT',revision:1,quoteEligible:false});
      expect(await service.draft(input,{...context,requestId:'retry-request'})).toEqual(first);
      await expect(service.draft({...input,reason:'other'},context)).rejects.toMatchObject({status:409});
      const next=await service.draft({...input,expectedRevision:1},{...context,idempotencyKey:'next-test'});
      expect(next.data.tariff.revision).toBe(2);
      const list=await service.list({methodCode:method.code});
      expect(list.data.items.map(x=>x.id)).toEqual([next.data.tariff.id]);
      expect(JSON.stringify(list)).not.toContain('private');
      expect(await service.read(first.data.tariff.id)).toMatchObject({data:{tariff:{sourceReference:'private-test-source',zones:[{tiers:[{rateRial:'1000'}]}]}}});
      expect(await tx.auditLog.count({where:{actorId:header.actorId,action:'shipping.tariff.draft'}})).toBe(2);
      expect((await tx.shippingMethod.findUniqueOrThrow({where:{id:method.id}})).amount).toBe(1234n);
      expect(await tx.shippingTariffRevision.count({where:{shippingMethodId:method.id,status:'APPROVED'}})).toBe(0);
    })).rejects.toBe(rollback);
  });
  it('rejects a deferred orphan zone or charge at transaction commit', async () => {
    const id = `orphan-${randomUUID()}`;
    await expect(prisma.$transaction(async tx => { await tx.shippingTariffZone.create({ data: { tariffRevisionId: id, code: 'near', formula: 'TIER_TOTAL' } }); })).rejects.toThrow();
    await expect(prisma.$transaction(async tx => { await tx.shippingTariffCharge.create({ data: { tariffRevisionId: id, key: 'PACKAGING', treatment: 'SEPARATE', amountRial: 1n, approvalReference: 'fixture' } }); })).rejects.toThrow();
    expect(await prisma.shippingTariffZone.count({ where: { tariffRevisionId: id } })).toBe(0);
    expect(await prisma.shippingTariffCharge.count({ where: { tariffRevisionId: id } })).toBe(0);
  });
  it('rejects header-first insert without a complete snapshot', async () => {
    await expect(withFixture(async ({ seal }) => { await seal(); })).rejects.toThrow();
  });
  it.each([
    ['missing route', { skipDestination: true }], ['incorrect geography pair', { province: 'b', city: 'local' }],
    ['incomplete tier coverage', { upper: 9999n }], ['zero carrier rate', { rate: 0n }], ['fee cap overflow without bigint overflow', { rate: 9223372036854775807n }],
  ] as const)('rejects %s before sealing', async (_label, options) => {
    await expect(withFixture(async ({ insertChildren, seal }) => { await insertChildren(options); await seal(); })).rejects.toThrow();
  });
  const invalidHeaders: [string, Partial<Header>][] = [
    ['wrong snapshot hash', { geographySnapshotSha256: '0'.repeat(64) }], ['invalid origin', { originProvinceId: 'b' }],
    ['stale method revision', { shippingMethodPolicyRevision: 'stale' }], ['wrong package identity', { packageCode: 'wrong' }],
    ['unapproved package class', { allowedClasses: ['FRAGILE'] }], ['gross cap exceeds package', { maxGrossWeightGrams: 15001n }],
    ['package exceeds dimensions', { maxOuterLengthMm: 209 }], ['missing volumetric divisor', { ratingBasis: 'MAX_ACTUAL_VOLUMETRIC' }],
    ['unexpected volumetric divisor', { volumetricDivisorCm3PerKg: 5000 }], ['missing approval', { approvalReference: null }],
    ['invalid validity period', { startsAt: new Date('2028-01-01T00:00:00Z') }],
  ];
  it.each(invalidHeaders)('rejects %s at the database boundary', async (_label, override) => {
    await expect(withFixture(async ({ insertChildren, seal }) => { await insertChildren(); await seal(override); })).rejects.toThrow();
  });
  it('rejects an old geography revision on approval after a newer version is published', async () => {
    await expect(withFixture(async ({ tx, header, insertChildren, seal }) => {
      const g = await tx.deliveryGeographyRevision.findUniqueOrThrow({ where: { version: header.geographyVersion } });
      await tx.deliveryGeographyRevision.create({ data: { version: g.version + 1, sourceUrl: g.sourceUrl, provinces: g.provinces as Prisma.InputJsonValue } });
      await insertChildren(); await seal();
    })).rejects.toThrow();
  });
  it('holds a revision-scoped advisory lock across child insertion and seal on a separate connection', async () => {
    await expect(withFixture(async ({ header, insertChildren, seal }) => {
      await insertChildren();
      const testLock = async () => prisma.$transaction(async other => {
        const [result] = await other.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('shipping-tariff-revision:' || ${header.id!}::text, 0)) AS acquired`;
        return result.acquired;
      });
      expect(await testLock()).toBe(false);
      await seal();
      expect(await testLock()).toBe(false);
    })).rejects.toBe(rollback);
  });
  it('rejects appended child even inside the transaction that sealed the header', async () => {
    await expect(withFixture(async ({ tx, header, insertChildren, seal }) => {
      await insertChildren(); await seal();
      await tx.shippingTariffCharge.create({ data: { tariffRevisionId: header.id!, key: 'ADDITIONAL:EXTRA', treatment: 'SEPARATE', amountRial: 1n, approvalReference: 'fixture' } });
    })).rejects.toThrow();
  });
  it.each(['ShippingTariffRevision','ShippingTariffZone','ShippingTariffDestination','ShippingTariffTier','ShippingTariffCharge'] as const)('rejects normal update/delete on sealed %s evidence', async table => {
    for (const operation of ['UPDATE','DELETE']) {
      await expect(withFixture(async ({ tx, header, insertChildren, seal }) => {
        await insertChildren(); await seal();
        const id = header.id!;
        if (table === 'ShippingTariffRevision') {
          if (operation === 'UPDATE') await tx.$executeRaw`UPDATE "ShippingTariffRevision" SET "id" = "id" WHERE "id" = ${id}`;
          else await tx.$executeRaw`DELETE FROM "ShippingTariffRevision" WHERE "id" = ${id}`;
        } else if (table === 'ShippingTariffZone') {
          if (operation === 'UPDATE') await tx.$executeRaw`UPDATE "ShippingTariffZone" SET "tariffRevisionId" = "tariffRevisionId" WHERE "tariffRevisionId" = ${id}`;
          else await tx.$executeRaw`DELETE FROM "ShippingTariffZone" WHERE "tariffRevisionId" = ${id}`;
        } else if (table === 'ShippingTariffDestination') {
          if (operation === 'UPDATE') await tx.$executeRaw`UPDATE "ShippingTariffDestination" SET "tariffRevisionId" = "tariffRevisionId" WHERE "tariffRevisionId" = ${id}`;
          else await tx.$executeRaw`DELETE FROM "ShippingTariffDestination" WHERE "tariffRevisionId" = ${id}`;
        } else if (table === 'ShippingTariffTier') {
          if (operation === 'UPDATE') await tx.$executeRaw`UPDATE "ShippingTariffTier" SET "tariffRevisionId" = "tariffRevisionId" WHERE "tariffRevisionId" = ${id}`;
          else await tx.$executeRaw`DELETE FROM "ShippingTariffTier" WHERE "tariffRevisionId" = ${id}`;
        } else {
          if (operation === 'UPDATE') await tx.$executeRaw`UPDATE "ShippingTariffCharge" SET "tariffRevisionId" = "tariffRevisionId" WHERE "tariffRevisionId" = ${id}`;
          else await tx.$executeRaw`DELETE FROM "ShippingTariffCharge" WHERE "tariffRevisionId" = ${id}`;
        }
      })).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
    }
  });
});
