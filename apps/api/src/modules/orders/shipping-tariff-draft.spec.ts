import 'reflect-metadata';
import { describe,expect,it,vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { ShippingTariffDraftService } from './shipping-tariff-draft.service';
import { tariffDraft,tariffList,tariffReference } from './shipping-tariff-draft.validation';
const geoHash='a'.repeat(64);
const input={methodCode:'post',packageCode:'box',originProvinceId:'a',originCityId:'origin',expectedRevision:null,expectedMethodPolicyRevision:'fixed-policy',
  expectedPackageRevisionId:'pkg-id',expectedGeographyVersion:2,expectedGeographySnapshotSha256:geoHash,sourceReference:'private-source',
  startsAt:'2026-01-01T00:00:00.000Z',endsAt:'2027-01-01T00:00:00.000Z',allowedClasses:['STANDARD','LONG'],maxOuterLengthMm:250,maxOuterWidthMm:150,maxOuterHeightMm:150,
  maxGrossWeightGrams:'10000',minChargeableWeightGrams:'100',maxChargeableWeightGrams:'10000',maxQuoteAmountRial:'10000',ratingBasis:'ACTUAL_ONLY',volumetricDivisorCm3PerKg:null,billingIncrementGrams:100,
  zones:[{code:'near',formula:'TIER_TOTAL',baseRateRial:null,destinations:[{provinceId:'a',cityId:'local'},{provinceId:'a',cityId:'local2'}],
    tiers:[{upperInclusiveGrams:'10000',rateRial:'1000'},{upperInclusiveGrams:'500',rateRial:'500'}]}],
  charges:[{key:'INSURANCE',treatment:'CARRIER_INCLUDED',amountRial:null,approvalReference:'private-included'},{key:'PACKAGING',treatment:'SEPARATE',amountRial:'100',approvalReference:'private-fee'}],reason:'private reason'};
const context={actorId:'staff',requestId:'req',idempotencyKey:'key'};
function setup(){
  const order:string[]=[];
  const child=(name:string)=>vi.fn(async (arg:{data:unknown[]})=>{order.push(name);return {count:arg.data.length};});
  const tx={$executeRaw:vi.fn(),$queryRaw:vi.fn(async()=>[{version:2,sha256:geoHash,validOrigin:true}]),
    shippingMethod:{findUnique:vi.fn(async()=>({id:'m-id',code:'post',policyRevision:'fixed-policy',isActive:false}))},
    shippingPackageRevision:{findFirst:vi.fn(async()=>({id:'pkg-id',code:'box',revision:1,status:'DRAFT',allowedClasses:['STANDARD','LONG'],emptyWeightGrams:100,maxGrossWeightGrams:15000,outerLengthMm:210,outerWidthMm:110,outerHeightMm:110}))},
    shippingTariffRevision:{findUnique:vi.fn(),findFirst:vi.fn(),create:vi.fn(async(arg:{data:Record<string,unknown>})=>{order.push('header');return {...arg.data,createdAt:new Date('2026-01-01')};})},
    shippingTariffZone:{createMany:child('zone')},shippingTariffDestination:{createMany:child('destination')},shippingTariffTier:{createMany:child('tier')},shippingTariffCharge:{createMany:child('charge')}};
  const db={...tx,$transaction:vi.fn(async(op:(t:typeof tx)=>unknown)=>op(tx))};
  const audit={record:vi.fn(async (input:unknown,tx:unknown)=>{void input;void tx;order.push('audit');})};
  return {service:new ShippingTariffDraftService(db as unknown as PrismaService,audit as unknown as AuditLogService),tx,order,audit,db};
}
describe('bounded canonical tariff draft contract',()=>{
  it('canonicalizes reorderable sets and preserves exact IRR',()=>{
    const draft=tariffDraft(input);
    expect(draft.zones[0].tiers.map(t=>t.upperInclusiveGrams)).toEqual(['500','10000']);
    const shuffled={...input,allowedClasses:[...input.allowedClasses].reverse(),charges:[...input.charges].reverse(),zones:input.zones.map(z=>({...z,tiers:[...z.tiers].reverse(),destinations:[...z.destinations].reverse()}))};
    expect(tariffDraft(shuffled)).toEqual(draft);
    expect(tariffList({methodCode:'post',limit:'100'})).toMatchObject({limit:100});
  });
  it.each([
    {status:'APPROVED'}, {approvalReference:'fake'}, {maxQuoteAmountRial:10000}, {maxQuoteAmountRial:'9223372036854775808'},
    {allowedClasses:['RESTRICTED']}, {allowedClasses:['LONG','LONG']}, {volumetricDivisorCm3PerKg:5000}, {ratingBasis:'MAX_ACTUAL_VOLUMETRIC'},
    {endsAt:'2026-01-01T00:00:00.000Z'}, {sourceReference:' '}, {expectedGeographySnapshotSha256:'unverified'}, {expectedRevision:0},
    {charges:[{key:'PACKAGING',treatment:'SEPARATE',amountRial:'0',approvalReference:'evidence'}]},
    {charges:[{key:'ADDITIONAL:PACKAGING',treatment:'SEPARATE',amountRial:'10',approvalReference:'evidence'}]},
    {charges:[input.charges[0],input.charges[0]]}, {maxQuoteAmountRial:'1000'},
    {zones:[{...input.zones[0],destinations:[{provinceId:'a',cityId:'local'},{provinceId:'a',cityId:'local'}]}]},
    {zones:[{...input.zones[0],tiers:[{upperInclusiveGrams:'500',rateRial:'1000'}]}]},
    {zones:[{...input.zones[0],tiers:[{upperInclusiveGrams:'10000',rateRial:'0'}]}]},
  ])('rejects invalid draft %j',patch=>expect(()=>tariffDraft({...input,...patch})).toThrow());
  it('refuses partial list cursor and excess page',()=>{
    expect(()=>tariffList({methodCode:'post',afterPackageCode:'box'})).toThrow();
    expect(()=>tariffList({methodCode:'post',limit:'101'})).toThrow();
  });
});
describe('inactive tariff draft command',()=>{
  it('inserts children before sealed DRAFT then audits, without source refs or quote authorization',async()=>{
    const {service,tx,order,audit}=setup();
    const res=await service.draft(input,context);
    expect(order).toEqual(['zone','destination','tier','charge','header','audit']);
    expect(res.data.tariff).toMatchObject({status:'DRAFT',revision:1,quoteEligible:false,maxQuoteAmountRial:'10000'});
    expect(tx.shippingTariffRevision.create.mock.calls[0][0].data).toMatchObject({approvalReference:null,packageRevisionId:'pkg-id',shippingMethodPolicyRevision:'fixed-policy',geographyVersion:2});
    expect(JSON.stringify(res)).not.toContain('private');
    expect(JSON.stringify(audit.record.mock.calls[0][0])).not.toContain('private');
  });
  it('replays exact canonical command despite reordered items; conflicts on changed payload',async()=>{
    const {service,tx,audit}=setup();
    const first=await service.draft(input,context);
    tx.shippingTariffRevision.findUnique.mockResolvedValue(await tx.shippingTariffRevision.create.mock.results[0].value);
    expect(await service.draft({...input,charges:[...input.charges].reverse()},context)).toEqual(first);
    await expect(service.draft({...input,reason:'other'},context)).rejects.toMatchObject({status:409});
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(tx.shippingTariffRevision.create).toHaveBeenCalledTimes(1);
  });
  it.each([{expectedPackageRevisionId:'stale'},{expectedGeographyVersion:1},{expectedGeographySnapshotSha256:'b'.repeat(64)},{expectedMethodPolicyRevision:'stale'},{expectedRevision:1},{maxGrossWeightGrams:'15001'},{maxOuterLengthMm:209}])('rejects stale sources or package limits before writes',async(patch)=>{
    const{service,tx,audit}=setup();
    await expect(service.draft({...input,...patch},context)).rejects.toMatchObject({status:409});
    expect(tx.shippingTariffZone.createMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('authoritative draft editor reference',()=>{
  const selected={methodCode:'post',packageCode:'box',originProvinceId:'a',originCityId:'origin'};
  it('uses the same exact selection parser; rejects extra, missing or ambiguous query values',()=>{
    expect(tariffReference(selected)).toEqual(selected);
    expect(()=>tariffReference({...selected,expectedRevision:1})).toThrow();
    expect(()=>tariffReference({...selected,originCityId:['origin','other']})).toThrow();
    expect(()=>tariffReference({...selected,originCityId:undefined})).toThrow();
  });
  it('returns current DB references, inactive method and unavailable approval; never writes',async()=>{
    const{service,tx,audit}=setup();
    tx.shippingTariffRevision.findFirst.mockResolvedValue({revision:2});
    const result=await service.reference(selected);
    expect(result.data.reference).toMatchObject({methodCode:'post',methodActive:false,methodPolicyRevision:'fixed-policy',packageRevisionId:'pkg-id',packageRevision:1,packageStatus:'DRAFT',
      geographyVersion:2,geographySnapshotSha256:geoHash,expectedRevision:2,packageCostProvenance:'UNAVAILABLE',approvalAvailable:false,quoteEligible:false});
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1); // SET TRANSACTION READ ONLY
    expect(tx.shippingTariffRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it.each(['missing-method','retired-package','missing-geography','invalid-origin'])('rejects %s without writes',async kind=>{
    const{service,tx,audit}=setup();
    if(kind==='missing-method')tx.shippingMethod.findUnique.mockResolvedValue(null as never);
    if(kind==='retired-package')tx.shippingPackageRevision.findFirst.mockResolvedValue({status:'RETIRED'} as never);
    if(kind==='missing-geography')tx.$queryRaw.mockResolvedValue([]);
    if(kind==='invalid-origin')tx.$queryRaw.mockResolvedValue([{version:2,sha256:geoHash,validOrigin:false}]);
    await expect(service.reference(selected)).rejects.toMatchObject({status:409});
    expect(tx.shippingTariffRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('tariff staff read boundaries and durable failure outcomes',()=>{
  it('lists bounded family heads without private evidence and exposes exact rates only in detail',async()=>{
    const{service,tx,audit}=setup();
    const changed={...input,zones:[{...input.zones[0],formula:'BASE_PLUS_TIER',baseRateRial:'50'}]};
    await service.draft(changed,context);
    const row=await tx.shippingTariffRevision.create.mock.results[0].value;
    const second={...row,id:'second',packageCode:'next-box'};
    tx.$queryRaw.mockResolvedValue([row,second] as never);
    const list=await service.list({methodCode:'post',limit:'1'});
    expect(list.data.items).toHaveLength(1);
    expect(list.data.nextCursor).toEqual({afterPackageCode:'box',afterOriginProvinceId:'a',afterOriginCityId:'origin'});
    expect(JSON.stringify(list)).not.toContain('private');
    tx.$queryRaw.mockResolvedValue([row] as never);
    expect((await service.list({methodCode:'post',limit:'1'})).data.nextCursor).toBeNull();
    tx.shippingTariffRevision.findUnique.mockResolvedValue({...row,
      zones:[{code:'near',formula:'BASE_PLUS_TIER',baseRateRial:50n,destinations:input.zones[0].destinations,tiers:[{upperInclusiveGrams:500n,rateRial:500n}]}],
      charges:[{key:'PACKAGING',treatment:'SEPARATE',amountRial:100n,approvalReference:'private-fee'},
        {key:'INSURANCE',treatment:'CARRIER_INCLUDED',amountRial:null,approvalReference:'private-included'}]});
    const detail=await service.read(row.id);
    expect(detail.data.tariff).toMatchObject({sourceReference:'private-source',status:'DRAFT',quoteEligible:false,zones:[{baseRateRial:'50',tiers:[{rateRial:'500'}]}],
      charges:[{amountRial:'100'},{amountRial:null}]});
    expect(tx.shippingTariffRevision.create).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
  it('rejects unknown method and unknown tariff ID as 404, never returns an invented family',async()=>{
    const{service,tx,audit}=setup();
    tx.shippingMethod.findUnique.mockResolvedValue(null as never);
    await expect(service.list({methodCode:'post'})).rejects.toMatchObject({status:404,response:{code:'NOT_FOUND'}});
    await expect(service.read('unknown')).rejects.toMatchObject({status:404,response:{code:'NOT_FOUND'}});
    expect(tx.shippingTariffRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('returns an empty family head rather than assuming an approved tariff; rejects missing package',async()=>{
    const{service,tx}=setup();
    const selected={methodCode:'post',packageCode:'box',originProvinceId:'a',originCityId:'origin'};
    expect((await service.reference(selected)).data.reference).toMatchObject({expectedRevision:null,approvalAvailable:false,quoteEligible:false});
    tx.shippingPackageRevision.findFirst.mockResolvedValue(null as never);
    await expect(service.reference(selected)).rejects.toMatchObject({status:409});
    expect(tx.shippingTariffRevision.create).not.toHaveBeenCalled();
  });
  it('retries serialization conflicts and performs just one tracked append/audit',async()=>{
    const{service,tx,audit,db}=setup();
    db.$transaction.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('transaction aborted',{code:'P2034',clientVersion:'6.19.3'}));
    expect((await service.draft(input,context)).data.tariff).toMatchObject({status:'DRAFT',revision:1,quoteEligible:false});
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.shippingTariffRevision.create).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
  it.each([{code:'P2004'},{code:'P2010',meta:{code:'23503'}},{code:'P2010',meta:{code:'55P03'}}])('maps integrity/lock failures to conflicts without sealing a revision',async error=>{
    const{service,tx,audit}=setup();
    tx.shippingTariffZone.createMany.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('sensitive database detail',{...error,clientVersion:'6.19.3'}));
    await expect(service.draft(input,context)).rejects.toMatchObject({status:409,response:{code:'TARIFF_DRAFT_CONFLICT'}});
    expect(tx.shippingTariffRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('rejects untracked actors and sanitizes unexpected DB failures before writes',async()=>{
    const{service,db,tx,audit}=setup();
    await expect(service.draft(input,{...context,requestId:'no-request-id'})).rejects.toMatchObject({status:500,response:{code:'TARIFF_DRAFT_UNAVAILABLE'}});
    expect(db.$transaction).not.toHaveBeenCalled();
    tx.shippingMethod.findUnique.mockRejectedValueOnce(new Error('private database connection detail'));
    await expect(service.reference({methodCode:'post',packageCode:'box',originProvinceId:'a',originCityId:'origin'})).rejects.toMatchObject({status:500,response:{code:'TARIFF_DRAFT_UNAVAILABLE',message:'Tariff evidence could not be confirmed; retry the same tracked request.'}});
    expect(tx.shippingTariffRevision.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
