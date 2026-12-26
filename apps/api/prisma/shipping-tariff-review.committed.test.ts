import {createHash,randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {Prisma} from '@prisma/client';
import {PrismaService} from '../src/database/prisma.service';
import {AuditLogService} from '../src/modules/audit/audit-log.service';
import {ShippingTariffDraftService} from '../src/modules/orders/shipping-tariff-draft.service';
import {ShippingTariffReviewService} from '../src/modules/orders/shipping-tariff-review.service';
import type {ShippingTariffReviewPolicy,TariffReviewDecision} from '../src/modules/orders/shipping-tariff-review.validation';
import {assertIsolatedTestDatabase} from '../src/test/database-url.guard';

const db=new PrismaService(),audit=new AuditLogService(db);
const safeDigest=(s:string)=>createHash('sha256').update(s).digest('hex');
const basePolicy={enabled:true,revision:'TEST-AUTHORITY-1',maxQuoteAmountRial:10000n,maxGrossWeightGrams:15000n,maxChargeableWeightGrams:18000n,maxOuterDimensionMm:500,maxValidityDays:30} as const;
describe.sequential('Independent tracked manual tariff review in dedicated PostgreSQL',()=>{
  let connected=false;
  beforeAll(async()=>{
    const guard=assertIsolatedTestDatabase({databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV});
    if(process.env.SHIPPING_TARIFF_REVIEW_COMMITTED_TEST!=='1'||guard.databaseName!=='shipping_tariff_review_test'||new URL(guard.databaseUrl).hostname!=='127.0.0.1')throw Error('Explicit fresh disposable loopback tariff review DB required');
    await db.$connect();connected=true;
    if(await db.user.count()!==0||await db.shippingTariffRevision.count()!==0)throw Error('Database must be empty');
  });
  afterAll(async()=>{if(connected)await db.$disconnect();});
  async function fixture(options:{packageFee?:string;methodActive?:boolean}={}){
    const suffix=randomUUID().replaceAll('-',''),createdAt=new Date(Date.now()-60000);
    const [author,reviewer]=await Promise.all(['author','reviewer'].map(label=>db.user.create({data:{email:`${label}-${suffix}@example.test`,status:'ACTIVE',isEmailVerified:true,emailVerifiedAt:new Date(),createdAt}})));
    const method=await db.shippingMethod.create({data:{code:'review-'+suffix,title:'Synthetic fixed method',amount:1234n,policyRevision:'fixture-'+suffix,isActive:options.methodActive??true}});
    const latest=await db.deliveryGeographyRevision.findFirst({orderBy:{version:'desc'}});
    const geography=await db.deliveryGeographyRevision.create({data:{version:(latest?.version??0)+1,sourceUrl:'https://example.test/geography',provinces:[
      {id:'a',code:'A',name:'A',cities:[{id:'origin',name:'Origin'},{id:'local',name:'Local'}]}]}});
    const [geoHash]=await db.$queryRaw<{sha256:string}[]>`SELECT encode(sha256(convert_to(jsonb_build_array("sourceUrl","provinces")::text,'UTF8')),'hex') AS sha256 FROM "DeliveryGeographyRevision" WHERE "version"=${geography.version}`;
    const box=await db.shippingPackageRevision.create({data:{code:'box-'+suffix,revision:1,status:'APPROVED',title:'Synthetic measured box',emptyWeightGrams:100,
      innerLengthMm:200,innerWidthMm:100,innerHeightMm:100,outerLengthMm:210,outerWidthMm:110,outerHeightMm:110,
      maxGrossWeightGrams:15000,allowedClasses:['STANDARD'],protectsFragile:false,costRial:50n,measuredAt:new Date(Date.now()-60000),
      reason:'fixture',actorId:author.id,requestId:'package-fixture'}});
    await db.shippingPackageCommand.create({data:{actorId:author.id,keyHash:safeDigest(suffix+'k'),payloadHash:safeDigest(suffix+'p'),revisionId:box.id,costEvidenceReference:'private-box-evidence'}});
    const input={methodCode:method.code,packageCode:box.code,originProvinceId:'a',originCityId:'origin',expectedRevision:null,expectedMethodPolicyRevision:method.policyRevision,
      expectedPackageRevisionId:box.id,expectedGeographyVersion:geography.version,expectedGeographySnapshotSha256:geoHash.sha256,sourceReference:'private-carrier-schedule',
      startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+7*86400000).toISOString(),allowedClasses:['STANDARD'],
      maxOuterLengthMm:250,maxOuterWidthMm:150,maxOuterHeightMm:150,maxGrossWeightGrams:'10000',minChargeableWeightGrams:'100',maxChargeableWeightGrams:'10000',
      maxQuoteAmountRial:'10000',ratingBasis:'ACTUAL_ONLY',volumetricDivisorCm3PerKg:null,billingIncrementGrams:100,
      zones:[{code:'near',formula:'TIER_TOTAL',baseRateRial:null,destinations:[{provinceId:'a',cityId:'local'}],tiers:[{upperInclusiveGrams:'10000',rateRial:'1000'}]}],
      charges:[{key:'PACKAGING',treatment:'SEPARATE',amountRial:options.packageFee??'50',approvalReference:'private-charge-evidence'}],reason:'synthetic draft'};
    const draft=await new ShippingTariffDraftService(db,audit).draft(input,{actorId:author.id,requestId:'draft-fixture',idempotencyKey:'draft'});
    return {author,reviewer,method,box,geography,draft:draft.data.tariff};
  }
  async function authority(id:string,decision:TariffReviewDecision){
    const [hash]=await db.$queryRaw<{sha256:string}[]>`SELECT shipping_tariff_review_evidence_hash(${id}) AS sha256`;
    return {sourceRevisionId:id,decision,reviewEvidenceSha256:hash.sha256,authorityReference:'private-commercial-authority',authorityExpiresAt:new Date(Date.now()+86400000).toISOString()};
  }
  const context=(actorId:string,key:string)=>({actorId,requestId:'review-'+key,idempotencyKey:key});
  it('approves exact sealed draft with independent trusted evidence, duplicate concurrent replay, then retires even after references advance',async()=>{
    const f=await fixture(),a=await authority(f.draft.id,'APPROVED');
    const policy:ShippingTariffReviewPolicy={...basePolicy,authorities:[a]};
    const service=new ShippingTariffReviewService(db,audit,policy);
    expect((await service.inspect(f.draft.id,f.reviewer.id)).data).toMatchObject({approvalCandidate:true,reviewEvidenceSha256:a.reviewEvidenceSha256});
    expect((await service.inspect(f.draft.id,f.author.id)).data).toMatchObject({approvalCandidate:false,approvalBlocker:'INDEPENDENT_REVIEWER_REQUIRED'});
    const input={expectedRevision:1,expectedReviewEvidenceSha256:a.reviewEvidenceSha256,decision:'APPROVED',reason:'synthetic review'};
    await expect(service.review(f.draft.id,input,context(f.author.id,'self'))).rejects.toMatchObject({status:409});
    const approved=await Promise.all([service.review(f.draft.id,input,context(f.reviewer.id,'approve')),service.review(f.draft.id,input,context(f.reviewer.id,'approve'))]);
    expect(approved[0]).toEqual(approved[1]);const result=approved[0].data.tariff;
    expect(result).toMatchObject({status:'APPROVED',revision:2,quoteEligible:false,operationallyActivated:false,providerVerified:false});
    const command=await db.shippingTariffReviewCommand.findUniqueOrThrow({where:{resultRevisionId:result.id},include:{draft:true}});
    expect(command).toMatchObject({sourceRevisionId:f.draft.id,draftRevisionId:f.draft.id,actorId:f.reviewer.id,decision:'APPROVED'});
    expect(command.draft.actorId).toBe(f.author.id);
    expect(await db.shippingTariffReviewCommand.count()).toBe(1);
    expect(await db.auditLog.count({where:{action:'shipping.tariff.approved'}})).toBe(1);
    await expect(service.review(f.draft.id,{...input,reason:'changed'},context(f.reviewer.id,'approve'))).rejects.toMatchObject({status:409});
    expect(await db.shippingMethod.findUniqueOrThrow({where:{id:f.method.id}})).toEqual(f.method);
    expect(JSON.stringify(result)).not.toContain('private');
    await db.deliveryGeographyRevision.create({data:{version:f.geography.version+1,sourceUrl:f.geography.sourceUrl,provinces:f.geography.provinces as Prisma.InputJsonValue}});
    const retireAuthority=await authority(result.id,'RETIRED');
    const retirement=new ShippingTariffReviewService(db,audit,{...basePolicy,authorities:[retireAuthority]});
    const retired=await retirement.review(result.id,{expectedRevision:2,expectedReviewEvidenceSha256:retireAuthority.reviewEvidenceSha256,decision:'RETIRED',reason:'synthetic withdrawal'},
      context(f.reviewer.id,'retire'));
    expect(retired.data.tariff).toMatchObject({status:'RETIRED',revision:3,quoteEligible:false,operationallyActivated:false});
    expect(await db.shippingTariffReviewCommand.findUnique({where:{resultRevisionId:retired.data.tariff.id}})).toMatchObject({draftRevisionId:f.draft.id,sourceRevisionId:result.id,decision:'RETIRED'});
    expect(await db.shippingTariffReviewCommand.count()).toBe(2);
    await expect(db.shippingTariffReviewCommand.update({where:{id:command.id},data:{authorityReference:'altered'}})).rejects.toThrow();
  });
  it('rejects forged/missing commercial authority, stale hashes and package cost mismatches without creating approval',async()=>{
    const f=await fixture({packageFee:'51'}),a=await authority(f.draft.id,'APPROVED');
    const service=new ShippingTariffReviewService(db,audit,{...basePolicy,authorities:[a]});
    expect((await service.inspect(f.draft.id,f.reviewer.id)).data).toMatchObject({approvalBlocker:'PACKAGE_COST_TREATMENT_CONFLICT'});
    const input={expectedRevision:1,expectedReviewEvidenceSha256:a.reviewEvidenceSha256,decision:'APPROVED',reason:'fixture'};
    await expect(service.review(f.draft.id,input,context(f.reviewer.id,'cost-mismatch'))).rejects.toMatchObject({status:409});
    expect(await db.shippingTariffReviewCommand.count()).toBe(2);
    const good=await fixture(),goodAuthority=await authority(good.draft.id,'APPROVED');
    const denied=new ShippingTariffReviewService(db,audit,{...basePolicy,authorities:[]});
    expect((await denied.inspect(good.draft.id,good.reviewer.id)).data).toMatchObject({approvalBlocker:'COMMERCIAL_AUTHORITY_UNAVAILABLE'});
    const actual=new ShippingTariffReviewService(db,audit,{...basePolicy,authorities:[goodAuthority]});
    await db.shippingMethod.update({where:{id:good.method.id},data:{policyRevision:'changed',version:{increment:1}}});
    await expect(actual.review(good.draft.id,{...input,expectedReviewEvidenceSha256:goodAuthority.reviewEvidenceSha256},context(good.reviewer.id,'stale'))).rejects.toMatchObject({status:409});
    expect(await db.shippingTariffReviewCommand.count()).toBe(2);
  });
});
