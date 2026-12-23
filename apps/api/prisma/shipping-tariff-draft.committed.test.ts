import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {PrismaService} from '../src/database/prisma.service';
import {AuditLogService} from '../src/modules/audit/audit-log.service';
import {ShippingTariffDraftService} from '../src/modules/orders/shipping-tariff-draft.service';
import {assertIsolatedTestDatabase} from '../src/test/database-url.guard';
const prisma=new PrismaService();
describe('disposable local committed concurrency probe',()=>{
  beforeAll(async()=>{
    // This probe intentionally commits immutable evidence only to the unique
    // disposable loopback rehearsal DB. CI must provision this DB separately, never use the shared integration database.
    const guarded=assertIsolatedTestDatabase({databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV});
    const url=new URL(guarded.databaseUrl);
    if(process.env.SHIPPING_TARIFF_COMMITTED_TEST!=='1'||guarded.databaseName!=='shipping_tariff_concurrency_test'||url.hostname!=='127.0.0.1')throw Error('Refusing committed probe: use a fresh, dedicated loopback shipping_tariff_concurrency_test with explicit opt-in.');
    await prisma.$connect();
    if(await prisma.user.count()!==0||await prisma.shippingMethod.count()!==0||await prisma.shippingPackageRevision.count()!==0||await prisma.shippingTariffRevision.count()!==0)throw Error('Refusing committed probe: disposable database is not fresh.');
  });
  afterAll(async()=>prisma.$disconnect());
  it('concurrent identical command and stale revision peers',async()=>{
    const suffix=randomUUID().replaceAll('-','');
    const actor=await prisma.user.create({data:{email:suffix+'@example.test',status:'ACTIVE',isEmailVerified:true,emailVerifiedAt:new Date(),createdAt:new Date(Date.now()-60000)}});
    const method=await prisma.shippingMethod.create({data:{code:'concurrent-'+suffix,title:'Fixture',amount:1234n,policyRevision:'fixed-'+suffix,isActive:false}});
    const pkg=await prisma.shippingPackageRevision.create({data:{code:'box-'+suffix,revision:1,status:'DRAFT',title:'Fixture',emptyWeightGrams:100,innerLengthMm:200,innerWidthMm:100,innerHeightMm:100,outerLengthMm:210,outerWidthMm:110,outerHeightMm:110,maxGrossWeightGrams:15000,allowedClasses:['STANDARD'],protectsFragile:false,costRial:null,measuredAt:new Date('2026-01-01'),reason:'fixture',actorId:actor.id,requestId:'fixture'}});
    const previous=await prisma.deliveryGeographyRevision.findFirst({orderBy:{version:'desc'}});
    const g=await prisma.deliveryGeographyRevision.create({data:{version:(previous?.version??0)+1,sourceUrl:'https://example.test/geo',provinces:[{id:'a',code:'A',name:'A',cities:[{id:'origin',name:'Origin'},{id:'local',name:'Local'}]}]}});
    const [fingerprint]=await prisma.$queryRaw<{digest:string}[]>`SELECT encode(sha256(convert_to(jsonb_build_array("sourceUrl","provinces")::text,'UTF8')),'hex') AS digest FROM "DeliveryGeographyRevision" WHERE "version"=${g.version}`;
    const draft={methodCode:method.code,packageCode:pkg.code,originProvinceId:'a',originCityId:'origin',expectedRevision:null,expectedMethodPolicyRevision:method.policyRevision,expectedPackageRevisionId:pkg.id,expectedGeographyVersion:g.version,expectedGeographySnapshotSha256:fingerprint.digest,
      sourceReference:'fixture',startsAt:'2026-01-01T00:00:00.000Z',endsAt:'2027-01-01T00:00:00.000Z',allowedClasses:['STANDARD'],maxOuterLengthMm:250,maxOuterWidthMm:150,maxOuterHeightMm:150,maxGrossWeightGrams:'10000',minChargeableWeightGrams:'100',maxChargeableWeightGrams:'10000',maxQuoteAmountRial:'10000',ratingBasis:'ACTUAL_ONLY',volumetricDivisorCm3PerKg:null,billingIncrementGrams:100,
      zones:[{code:'near',formula:'TIER_TOTAL',baseRateRial:null,destinations:[{provinceId:'a',cityId:'local'}],tiers:[{upperInclusiveGrams:'10000',rateRial:'1000'}]}],charges:[],reason:'fixture'};
    const service=new ShippingTariffDraftService(prisma,new AuditLogService(prisma));
    const selected={methodCode:method.code,packageCode:pkg.code,originProvinceId:'a',originCityId:'origin'};
    const before=await service.reference(selected);
    expect(before.data.reference).toMatchObject({methodCode:method.code,methodPolicyRevision:method.policyRevision,methodActive:false,packageRevisionId:pkg.id,packageStatus:'DRAFT',
      geographyVersion:g.version,geographySnapshotSha256:fingerprint.digest,expectedRevision:null,packageCostProvenance:'UNAVAILABLE',approvalAvailable:false,quoteEligible:false});
    await expect(service.reference({...selected,originCityId:'missing'})).rejects.toMatchObject({status:409});
    expect(await prisma.shippingTariffRevision.count({where:{shippingMethodId:method.id}})).toBe(0);
    expect(await prisma.auditLog.count({where:{actorId:actor.id,action:'shipping.tariff.draft'}})).toBe(0);
    const key=(k:string)=>({actorId:actor.id,requestId:'req-'+k,idempotencyKey:k});
    const identical=await Promise.all([service.draft(draft,key('same')),service.draft(draft,key('same'))]);
    expect(identical[0]).toEqual(identical[1]);
    expect(await prisma.shippingTariffRevision.count({where:{shippingMethodId:method.id}})).toBe(1);
    const next={...draft,expectedRevision:1};
    const peers=await Promise.allSettled([service.draft(next,key('peer1')),service.draft(next,key('peer2'))]);
    expect(peers.filter(p=>p.status==='fulfilled')).toHaveLength(1);
    const failure=peers.find(p=>p.status==='rejected');
    expect(failure).toMatchObject({status:'rejected',reason:{status:409}});
    expect(await prisma.shippingTariffRevision.count({where:{shippingMethodId:method.id}})).toBe(2);
    const conflict={...draft,expectedRevision:2};
    const payloadPeers=await Promise.allSettled([service.draft({...conflict,reason:'payload-a'},key('conflict-key')),service.draft({...conflict,reason:'payload-b'},key('conflict-key'))]);
    expect(payloadPeers.filter(p=>p.status==='fulfilled')).toHaveLength(1);
    expect(payloadPeers.find(p=>p.status==='rejected')).toMatchObject({status:'rejected',reason:{status:409,response:{code:'IDEMPOTENCY_CONFLICT'}}});
    expect(await prisma.shippingTariffRevision.count({where:{shippingMethodId:method.id}})).toBe(3);
    expect(await prisma.auditLog.count({where:{actorId:actor.id,action:'shipping.tariff.draft'}})).toBe(3);
    expect(await prisma.shippingTariffRevision.count({where:{shippingMethodId:method.id,status:'APPROVED'}})).toBe(0);
    expect((await service.reference(selected)).data.reference.expectedRevision).toBe(3);
    const latest=await prisma.deliveryGeographyRevision.findUniqueOrThrow({where:{version:g.version}});
    await prisma.deliveryGeographyRevision.update({where:{version:g.version},data:{sourceUrl:latest.sourceUrl+'/updated'}});
    const changed=await service.reference(selected);
    expect(changed.data.reference.geographyVersion).toBe(g.version);
    expect(changed.data.reference.geographySnapshotSha256).not.toBe(fingerprint.digest);
    await expect(service.draft({...draft,expectedRevision:3},key('stale-geography'))).rejects.toMatchObject({status:409});
    expect(await prisma.shippingTariffRevision.count({where:{shippingMethodId:method.id}})).toBe(3);
    expect(await prisma.auditLog.count({where:{actorId:actor.id,action:'shipping.tariff.draft'}})).toBe(3);
    // A newer measured package revision supersedes the earlier one even
    // without commercial activation; retired head must never fall back.
    const {id:oldId,createdAt:oldCreatedAt,...data}=pkg;
    void oldId;void oldCreatedAt;
    const approved=await prisma.shippingPackageRevision.create({data:{...data,revision:2,status:'APPROVED'}});
    expect((await service.reference(selected)).data.reference).toMatchObject({packageRevisionId:approved.id,packageRevision:2,packageStatus:'APPROVED',packageCostProvenance:'UNAVAILABLE',approvalAvailable:false,quoteEligible:false});
    await prisma.shippingPackageRevision.create({data:{...data,revision:3,status:'RETIRED'}});
    await expect(service.reference(selected)).rejects.toMatchObject({status:409});
    expect(await prisma.shippingTariffRevision.count({where:{shippingMethodId:method.id}})).toBe(3);


  });
});
