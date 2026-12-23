import { ConflictException,HttpException,Inject,Injectable,InternalServerErrorException,NotFoundException } from '@nestjs/common';
import { Prisma,type ShippingTariffRevision } from '@prisma/client';
import { randomUUID,createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { isPrismaTransactionConflict,withSerializableRetry } from '../../common/serializable-retry';
import { tariffId } from './shipping-tariff-draft.validation';
import { requireTariffReviewPolicy,tariffReviewInput,SHIPPING_TARIFF_REVIEW_POLICY,type ShippingTariffReviewPolicy,type TariffReviewAuthority,type TariffReviewDecision } from './shipping-tariff-review.validation';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const missing=()=>new NotFoundException({code:'NOT_FOUND',message:'Tariff revision not found.'});
const conflict=()=>new ConflictException({code:'TARIFF_REVIEW_CONFLICT',message:'Reload exact current evidence and independently approved commercial authority.'});
const unavailable=()=>new InternalServerErrorException({code:'TARIFF_REVIEW_UNAVAILABLE',message:'Tariff review could not be confirmed; retry the same command key.'});

async function snapshot(tx:Prisma.TransactionClient,id:string){
  const source=await tx.shippingTariffRevision.findUnique({where:{id},include:{shippingMethod:true,
    zones:{include:{destinations:true,tiers:true}},charges:true,reviewResult:{include:{draft:true}}}});
  if(!source)throw missing();
  const family={shippingMethodId:source.shippingMethodId,packageCode:source.packageCode,originProvinceId:source.originProvinceId,originCityId:source.originCityId};
  const head=await tx.shippingTariffRevision.findFirst({where:family,orderBy:{revision:'desc'},select:{id:true}});
  const pkg=await tx.shippingPackageRevision.findFirst({where:{code:source.packageCode},orderBy:{revision:'desc'},include:{command:true}});
  const [geo]=await tx.$queryRaw<{version:number;sha256:string;validOrigin:boolean}[]>`
    SELECT "version",encode(sha256(convert_to(jsonb_build_array("sourceUrl","provinces")::text,'UTF8')),'hex') AS sha256,
      shipping_tariff_has_location("provinces",${source.originProvinceId},${source.originCityId}) AS "validOrigin"
      FROM "DeliveryGeographyRevision" ORDER BY "version" DESC LIMIT 1`;
  const [hash]=await tx.$queryRaw<{sha256:string}[]>`SELECT shipping_tariff_review_evidence_hash(${id}) AS sha256`;
  if(!hash?.sha256)throw unavailable();
  const draft=source.status==='DRAFT'?source:source.reviewResult?.decision==='APPROVED'?source.reviewResult.draft:null;
  return {source,head,pkg,geo,hash:hash.sha256,draft};
}
type Snapshot=Awaited<ReturnType<typeof snapshot>>;
function decisionAuthority(s:Snapshot,actorId:string,decision:TariffReviewDecision,policy:ShippingTariffReviewPolicy,now:Date):{reason:string|null;authority:TariffReviewAuthority|undefined}{
  const authority=policy.authorities.find(a=>a.sourceRevisionId===s.source.id&&a.decision===decision&&a.reviewEvidenceSha256===s.hash&&new Date(a.authorityExpiresAt)>now);
  const fail=(reason:string)=>({reason,authority});
  if(s.head?.id!==s.source.id)return fail('SOURCE_NOT_CURRENT');
  if(!s.draft||s.draft.status!=='DRAFT'||!s.draft.commandKeyHash||!s.draft.commandFingerprint||s.draft.approvalReference!==null)return fail('DRAFT_PROVENANCE_MISSING');
  if(s.draft.actorId===actorId)return fail('INDEPENDENT_REVIEWER_REQUIRED');
  if(decision==='APPROVED'){
    if(s.source.status!=='DRAFT'||s.source.endsAt<=now)return fail('DRAFT_NOT_APPROVABLE');
    const {source,pkg,geo}=s;
    if(!source.shippingMethod.isActive||source.shippingMethod.policyRevision!==source.shippingMethodPolicyRevision)return fail('METHOD_EVIDENCE_STALE');
    if(!pkg||pkg.id!==source.packageRevisionId||pkg.status!=='APPROVED'||pkg.costRial===null||
      pkg.command?.actorId!==pkg.actorId||!pkg.command.costEvidenceReference)return fail('PACKAGE_EVIDENCE_STALE_OR_UNDOCUMENTED');
    if(!geo||!geo.validOrigin||geo.version!==source.geographyVersion||geo.sha256!==source.geographySnapshotSha256)return fail('GEOGRAPHY_EVIDENCE_STALE');
    const packageCharge=source.charges.find(c=>c.key==='PACKAGING');
    if((pkg.costRial>0n&&!packageCharge)||(packageCharge?.treatment==='SEPARATE'&&packageCharge.amountRial!==pkg.costRial))return fail('PACKAGE_COST_TREATMENT_CONFLICT');
    if(source.maxQuoteAmountRial>policy.maxQuoteAmountRial||source.maxGrossWeightGrams>policy.maxGrossWeightGrams||
      source.maxChargeableWeightGrams>policy.maxChargeableWeightGrams||
      Math.max(source.maxOuterLengthMm,source.maxOuterWidthMm,source.maxOuterHeightMm)>policy.maxOuterDimensionMm||
      source.endsAt.getTime()-source.startsAt.getTime()>policy.maxValidityDays*86400000)return fail('COMMERCIAL_BOUNDS_EXCEEDED');
  }else if(s.source.status==='RETIRED')return fail('ALREADY_RETIRED');
  // A tracked tariff can be retired even if its operational references drift.
  // The command must bind the fresh snapshot and preserve original historical
  // tariff exactly; retirement cannot make stale evidence newly quote eligible.
  if(!authority)return fail('COMMERCIAL_AUTHORITY_UNAVAILABLE');
  return {reason:null,authority};
}
function view(row:ShippingTariffRevision){
  return {id:row.id,revision:row.revision,status:row.status,shippingMethodId:row.shippingMethodId,packageRevisionId:row.packageRevisionId,
    geographyVersion:row.geographyVersion,startsAt:row.startsAt.toISOString(),endsAt:row.endsAt.toISOString(),
    maxQuoteAmountRial:row.maxQuoteAmountRial.toString(),operationallyActivated:false as const,quoteEligible:false as const,providerVerified:false as const};
}
async function batches<T>(rows:T[],write:(batch:T[])=>Promise<unknown>){
  for(let offset=0;offset<rows.length;offset+=250)await write(rows.slice(offset,offset+250));
}
@Injectable()
export class ShippingTariffReviewService{
  constructor(@Inject(PrismaService)private readonly prisma:PrismaService,@Inject(AuditLogService)private readonly audit:AuditLogService,
    @Inject(SHIPPING_TARIFF_REVIEW_POLICY)private readonly rawPolicy:unknown){}
  async inspect(idValue:unknown,actorId:string){
    const policy=requireTariffReviewPolicy(this.rawPolicy),id=tariffId(idValue);
    if(!actorId)throw unavailable();
    try{return await this.prisma.$transaction(async tx=>{
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const s=await snapshot(tx,id),now=new Date();
      const approval=decisionAuthority(s,actorId,'APPROVED',policy,now),retirement=decisionAuthority(s,actorId,'RETIRED',policy,now);
      return {data:{tariff:view(s.source),reviewEvidenceSha256:s.hash,isCurrent:s.head?.id===s.source.id,
        approvalCandidate:approval.reason===null,approvalBlocker:approval.reason,retirementCandidate:retirement.reason===null,retirementBlocker:retirement.reason}};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:5000,maxWait:2000});}catch(error){return this.fail(error);}
  }
  async review(idValue:unknown,raw:unknown,context:{actorId:string;requestId:string;idempotencyKey:string}){
    const policy=requireTariffReviewPolicy(this.rawPolicy),id=tariffId(idValue),input=tariffReviewInput(raw);
    if(!context.actorId||!context.requestId||context.requestId.length>100||context.requestId==='no-request-id')throw unavailable();
    const keyHash=digest(normalizeIdempotencyKey(context.idempotencyKey));
    // Includes trusted policy identity and input. Changing policy revision
    // requires a fresh key. Durable old exact replay never appends a new row.
    const payloadHash=digest(JSON.stringify([id,input,policy.revision,policy.maxQuoteAmountRial.toString(),policy.maxGrossWeightGrams.toString(),
      policy.maxChargeableWeightGrams.toString(),policy.maxOuterDimensionMm,policy.maxValidityDays]));
    try{const row=await withSerializableRetry({isContention:isPrismaTransactionConflict,backoffMs:25,conflictMessage:'Tariff changed concurrently; reload exact evidence.',
      operation:()=>this.prisma.$transaction(async tx=>{
      await tx.$executeRaw`SET LOCAL lock_timeout='2s'`;await tx.$executeRaw`SET LOCAL statement_timeout='10s'`;
      const replay=await tx.shippingTariffReviewCommand.findUnique({where:{actorId_keyHash:{actorId:context.actorId,keyHash}},include:{result:true}});
      if(replay){if(replay.payloadHash!==payloadHash)throw new ConflictException({code:'IDEMPOTENCY_CONFLICT',message:'Review retry key payload changed.'});return replay.result;}
      const identity=await tx.shippingTariffRevision.findUnique({where:{id},include:{shippingMethod:{select:{code:true}}}});
      if(!identity)throw missing();
      // Acquire existing logical writer locks in stable method/package/family
      // order. Geography writers append; lock this uncommon configuration table
      // during the short review so the current geography cannot change mid-seal.
      const locks=[
        advisoryLockIdKey('shipping-method',identity.shippingMethod.code),
        advisoryLockIdKey('shipping-package',identity.packageCode),
        advisoryLockIdKey('shipping-tariff-family',JSON.stringify([identity.shippingMethod.code,identity.packageCode,identity.originProvinceId,identity.originCityId])),
      ];
      for(const [hi,lo] of locks)await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int,${lo}::int)`;
      await tx.$executeRaw`LOCK TABLE "DeliveryGeographyRevision" IN SHARE MODE`;
      const s=await snapshot(tx,id),now=new Date(),verdict=decisionAuthority(s,context.actorId,input.decision,policy,now);
      if(s.source.revision!==input.expectedRevision||s.hash!==input.expectedReviewEvidenceSha256||verdict.reason!==null||!verdict.authority||!s.draft)throw conflict();
      const {authority}=verdict,source=s.source,nextId=randomUUID();
      await batches(source.zones.map(z=>({tariffRevisionId:nextId,code:z.code,formula:z.formula,baseRateRial:z.baseRateRial})),b=>tx.shippingTariffZone.createMany({data:b}));
      await batches(source.zones.flatMap(z=>z.destinations.map(d=>({tariffRevisionId:nextId,zoneCode:z.code,provinceId:d.provinceId,cityId:d.cityId}))),b=>tx.shippingTariffDestination.createMany({data:b}));
      await batches(source.zones.flatMap(z=>z.tiers.map(t=>({tariffRevisionId:nextId,zoneCode:z.code,upperInclusiveGrams:t.upperInclusiveGrams,rateRial:t.rateRial}))),b=>tx.shippingTariffTier.createMany({data:b}));
      await batches(source.charges.map(c=>({tariffRevisionId:nextId,key:c.key,treatment:c.treatment,amountRial:c.amountRial,approvalReference:c.approvalReference})),b=>tx.shippingTariffCharge.createMany({data:b}));
      const next=await tx.shippingTariffRevision.create({data:{id:nextId,shippingMethodId:source.shippingMethodId,shippingMethodPolicyRevision:source.shippingMethodPolicyRevision,
        packageRevisionId:source.packageRevisionId,packageCode:source.packageCode,geographyVersion:source.geographyVersion,geographySnapshotSha256:source.geographySnapshotSha256,
        originProvinceId:source.originProvinceId,originCityId:source.originCityId,revision:source.revision+1,status:input.decision,sourceReference:source.sourceReference,
        approvalReference:authority.authorityReference,startsAt:source.startsAt,endsAt:source.endsAt,allowedClasses:source.allowedClasses,maxOuterLengthMm:source.maxOuterLengthMm,
        maxOuterWidthMm:source.maxOuterWidthMm,maxOuterHeightMm:source.maxOuterHeightMm,maxGrossWeightGrams:source.maxGrossWeightGrams,
        minChargeableWeightGrams:source.minChargeableWeightGrams,maxChargeableWeightGrams:source.maxChargeableWeightGrams,maxQuoteAmountRial:source.maxQuoteAmountRial,
        ratingBasis:source.ratingBasis,volumetricDivisorCm3PerKg:source.volumetricDivisorCm3PerKg,billingRounding:source.billingRounding,billingIncrementGrams:source.billingIncrementGrams,
        reason:input.reason,actorId:context.actorId,requestId:context.requestId}});
      await tx.shippingTariffReviewCommand.create({data:{actorId:context.actorId,keyHash,payloadHash,sourceRevisionId:source.id,draftRevisionId:s.draft.id,resultRevisionId:next.id,
        decision:input.decision,reviewEvidenceSha256:s.hash,commercialPolicyRevision:policy.revision,authorityReference:authority.authorityReference,
        authorityExpiresAt:new Date(authority.authorityExpiresAt),maxQuoteAmountRial:policy.maxQuoteAmountRial,maxGrossWeightGrams:policy.maxGrossWeightGrams,
        maxChargeableWeightGrams:policy.maxChargeableWeightGrams,maxOuterDimensionMm:policy.maxOuterDimensionMm,maxValidityDays:policy.maxValidityDays}});
      await tx.$executeRaw`SET CONSTRAINTS "ShippingTariffZone_tariffRevisionId_fkey","ShippingTariffCharge_tariffRevisionId_fkey",shipping_tariff_review_required_command IMMEDIATE`;
      await this.audit.record({action:input.decision==='APPROVED'?'shipping.tariff.approved':'shipping.tariff.retired',entityType:'shipping_tariff',entityId:next.id,actorId:context.actorId,requestId:context.requestId,
        metadata:{sourceRevisionId:source.id,draftRevisionId:s.draft.id,revision:next.revision,reviewEvidenceSha256:s.hash,commercialPolicyRevision:policy.revision,
          providerVerified:false,operationallyActivated:false,quoteEligible:false}},tx);
      return next;
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000,maxWait:2000})});
    return {data:{tariff:view(row)}};
    }catch(error){return this.fail(error);}
  }
  private fail(error:unknown):never{
    if(error instanceof HttpException)throw error;
    if(error instanceof Prisma.PrismaClientKnownRequestError&&(error.code==='P2004'||(error.code==='P2010'&&['23514','23503','23001','55P03'].includes(String(error.meta?.code)))))throw conflict();
    throw unavailable();
  }
}
