import { ConflictException, HttpException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma, type ShippingTariffRevision } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { isPrismaTransactionConflict, withSerializableRetry } from '../../common/serializable-retry';
import { tariffDraft, tariffId, tariffList, tariffReference, type TariffSelection } from './shipping-tariff-draft.validation';

const hash = (value:string)=>createHash('sha256').update(value).digest('hex');
const conflict = () => new ConflictException({ code: 'TARIFF_DRAFT_CONFLICT', message: 'Reload the exact method, package, geography and latest tariff revision.' });
const unavailable = () => new InternalServerErrorException({ code: 'TARIFF_DRAFT_UNAVAILABLE', message: 'Tariff evidence could not be confirmed; retry the same tracked request.' });
const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Tariff revision or shipping method not found.' });
function summary(r: ShippingTariffRevision) {
  return { id:r.id,shippingMethodId:r.shippingMethodId,shippingMethodPolicyRevision:r.shippingMethodPolicyRevision,packageRevisionId:r.packageRevisionId,
    packageCode:r.packageCode,geographyVersion:r.geographyVersion,geographySnapshotSha256:r.geographySnapshotSha256,
    originProvinceId:r.originProvinceId,originCityId:r.originCityId,revision:r.revision,status:r.status,
    startsAt:r.startsAt.toISOString(),endsAt:r.endsAt.toISOString(),allowedClasses:r.allowedClasses,maxOuterLengthMm:r.maxOuterLengthMm,maxOuterWidthMm:r.maxOuterWidthMm,maxOuterHeightMm:r.maxOuterHeightMm,
    maxGrossWeightGrams:r.maxGrossWeightGrams.toString(),minChargeableWeightGrams:r.minChargeableWeightGrams.toString(),maxChargeableWeightGrams:r.maxChargeableWeightGrams.toString(),
    maxQuoteAmountRial:r.maxQuoteAmountRial.toString(),ratingBasis:r.ratingBasis,volumetricDivisorCm3PerKg:r.volumetricDivisorCm3PerKg,billingRounding:r.billingRounding,
    billingIncrementGrams:r.billingIncrementGrams,createdAt:r.createdAt.toISOString(),quoteEligible:false as const };
}
// One consistent database snapshot for both the read-only editor reference
// and append comparison. The DB owns the geography serialization and SHA.
async function resolveReference(tx:Prisma.TransactionClient,input:TariffSelection){
  const method=await tx.shippingMethod.findUnique({where:{code:input.methodCode},select:{id:true,code:true,policyRevision:true,isActive:true}});
  const pkg=await tx.shippingPackageRevision.findFirst({where:{code:input.packageCode},orderBy:{revision:'desc'}});
  const geography=(await tx.$queryRaw<{version:number;sha256:string;validOrigin:boolean}[]>`
    SELECT "version", encode(sha256(convert_to(jsonb_build_array("sourceUrl","provinces")::text,'UTF8')),'hex') AS sha256,
    shipping_tariff_has_location("provinces",${input.originProvinceId},${input.originCityId}) AS "validOrigin"
    FROM "DeliveryGeographyRevision" ORDER BY "version" DESC LIMIT 1`)[0];
  if(!method||!pkg||!geography||!geography.validOrigin||pkg.status==='RETIRED')throw conflict();
  const family={shippingMethodId:method.id,packageCode:pkg.code,originProvinceId:input.originProvinceId,originCityId:input.originCityId};
  const head=await tx.shippingTariffRevision.findFirst({where:family,orderBy:{revision:'desc'}});
  return {method,pkg,geography,family,head};
}
async function batches<T>(rows:T[], write:(batch:T[])=>Promise<unknown>) {
  for(let offset=0;offset<rows.length;offset+=250) await write(rows.slice(offset,offset+250));
}
@Injectable()
export class ShippingTariffDraftService {
  constructor(@Inject(PrismaService) private readonly prisma:PrismaService,@Inject(AuditLogService) private readonly audit:AuditLogService){}
  async reference(raw:unknown){
    const input=tariffReference(raw);
    try{
      return await this.prisma.$transaction(async tx=>{
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const {method,pkg,geography,head}=await resolveReference(tx,input);
        return {data:{reference:{methodCode:method.code,shippingMethodId:method.id,methodPolicyRevision:method.policyRevision,methodActive:method.isActive,
          packageCode:pkg.code,packageRevisionId:pkg.id,packageRevision:pkg.revision,packageStatus:pkg.status,
          packageLimits:{emptyWeightGrams:pkg.emptyWeightGrams,maxGrossWeightGrams:pkg.maxGrossWeightGrams,outerLengthMm:pkg.outerLengthMm,outerWidthMm:pkg.outerWidthMm,
            outerHeightMm:pkg.outerHeightMm,allowedClasses:pkg.allowedClasses},
          geographyVersion:geography.version,geographySnapshotSha256:geography.sha256,originProvinceId:input.originProvinceId,originCityId:input.originCityId,
          expectedRevision:head?.revision??null,packageCostProvenance:'UNAVAILABLE' as const,approvalAvailable:false as const,quoteEligible:false as const}}};
      },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:5000,maxWait:2000});
    }catch(error){return this.fail(error);}
  }
  async list(raw:unknown) {
    const query=tariffList(raw);
    try {
      const method=await this.prisma.shippingMethod.findUnique({where:{code:query.methodCode},select:{id:true}});
      if(!method) throw notFound();
      const rows=await this.prisma.$queryRaw<ShippingTariffRevision[]>`
        SELECT DISTINCT ON ("packageCode","originProvinceId","originCityId") *
        FROM "ShippingTariffRevision" WHERE "shippingMethodId"=${method.id}
        AND (${query.afterPackageCode}::text IS NULL OR ("packageCode","originProvinceId","originCityId") > (${query.afterPackageCode}::text,${query.afterOriginProvinceId}::text,${query.afterOriginCityId}::text))
        ORDER BY "packageCode","originProvinceId","originCityId","revision" DESC LIMIT ${query.limit+1}`;
      const items=rows.slice(0,query.limit).map(summary);
      const tail=items[items.length-1];
      return {data:{items,nextCursor:rows.length>query.limit?{afterPackageCode:tail.packageCode,afterOriginProvinceId:tail.originProvinceId,afterOriginCityId:tail.originCityId}:null}};
    }catch(error){return this.fail(error);}
  }
  async read(idValue:unknown){
    const id=tariffId(idValue);
    try{
      const r=await this.prisma.shippingTariffRevision.findUnique({where:{id},include:{zones:{orderBy:{code:'asc'},include:{destinations:{orderBy:[{provinceId:'asc'},{cityId:'asc'}]},tiers:{orderBy:{upperInclusiveGrams:'asc'}}}},charges:{orderBy:{key:'asc'}}}});
      if(!r)throw notFound();
      return {data:{tariff:{...summary(r),sourceReference:r.sourceReference,approvalReference:r.approvalReference,recordedReason:r.reason,recordedActorId:r.actorId,
        zones:r.zones.map(z=>({code:z.code,formula:z.formula,baseRateRial:z.baseRateRial?.toString()??null,destinations:z.destinations.map(d=>({provinceId:d.provinceId,cityId:d.cityId})),
          tiers:z.tiers.map(t=>({upperInclusiveGrams:t.upperInclusiveGrams.toString(),rateRial:t.rateRial.toString()}))})),
        charges:r.charges.map(c=>({key:c.key,treatment:c.treatment,amountRial:c.amountRial?.toString()??null,approvalReference:c.approvalReference}))}}};
    }catch(error){return this.fail(error);}
  }
  async draft(raw:unknown,context:{actorId:string;requestId:string;idempotencyKey:string}){
    const input=tariffDraft(raw);
    if(!context.actorId||!context.requestId||context.requestId.length>100||context.requestId==='no-request-id')throw unavailable();
    const commandKeyHash=hash(normalizeIdempotencyKey(context.idempotencyKey)),commandFingerprint=hash(JSON.stringify(input));
    try{
      const row=await withSerializableRetry({isContention:isPrismaTransactionConflict,conflictMessage:'Tariff evidence changed concurrently; reload the current revision.',backoffMs:25,operation:()=>this.prisma.$transaction(async tx=>{
        const [hi,lo]=advisoryLockIdKey('shipping-tariff-family',JSON.stringify([input.methodCode,input.packageCode,input.originProvinceId,input.originCityId]));
        await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '10s'`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int,${lo}::int)`;
        const prior=await tx.shippingTariffRevision.findUnique({where:{actorId_commandKeyHash:{actorId:context.actorId,commandKeyHash}}});
        if(prior){
          if(prior.commandFingerprint!==commandFingerprint)throw new ConflictException({code:'IDEMPOTENCY_CONFLICT',message:'This key belongs to a different tariff draft.'});
          return prior;
        }
        const {method,pkg,geography,family,head}=await resolveReference(tx,input);
        if(method.policyRevision!==input.expectedMethodPolicyRevision||
          pkg.id!==input.expectedPackageRevisionId||geography.version!==input.expectedGeographyVersion||geography.sha256!==input.expectedGeographySnapshotSha256||
          !input.allowedClasses.every(c=>pkg.allowedClasses.includes(c))||BigInt(input.maxGrossWeightGrams)<=BigInt(pkg.emptyWeightGrams)||BigInt(input.maxGrossWeightGrams)>BigInt(pkg.maxGrossWeightGrams)||
          input.maxOuterLengthMm<pkg.outerLengthMm||input.maxOuterWidthMm<pkg.outerWidthMm||input.maxOuterHeightMm<pkg.outerHeightMm)throw conflict();
        if((head?.revision??null)!==input.expectedRevision)throw conflict();
        const id=randomUUID();
        // Scalar createMany inserts use the deferred root FKs; children are sealed
        // by the header in the same transaction. No nested Prisma relation writes.
        await batches(input.zones.map(z=>({tariffRevisionId:id,code:z.code,formula:z.formula,baseRateRial:z.baseRateRial===null?null:BigInt(z.baseRateRial)})),b=>tx.shippingTariffZone.createMany({data:b}));
        await batches(input.zones.flatMap(z=>z.destinations.map(d=>({tariffRevisionId:id,zoneCode:z.code,...d}))),b=>tx.shippingTariffDestination.createMany({data:b}));
        await batches(input.zones.flatMap(z=>z.tiers.map(t=>({tariffRevisionId:id,zoneCode:z.code,upperInclusiveGrams:BigInt(t.upperInclusiveGrams),rateRial:BigInt(t.rateRial)}))),b=>tx.shippingTariffTier.createMany({data:b}));
        await batches(input.charges.map(c=>({tariffRevisionId:id,key:c.key,treatment:c.treatment,amountRial:c.amountRial===null?null:BigInt(c.amountRial),approvalReference:c.approvalReference})),b=>tx.shippingTariffCharge.createMany({data:b}));
        const next=await tx.shippingTariffRevision.create({data:{id,...family,shippingMethodPolicyRevision:method.policyRevision,packageRevisionId:pkg.id,geographyVersion:geography.version,
          geographySnapshotSha256:geography.sha256,revision:(head?.revision??0)+1,status:'DRAFT',sourceReference:input.sourceReference,approvalReference:null,startsAt:new Date(input.startsAt),endsAt:new Date(input.endsAt),
          allowedClasses:input.allowedClasses,maxOuterLengthMm:input.maxOuterLengthMm,maxOuterWidthMm:input.maxOuterWidthMm,maxOuterHeightMm:input.maxOuterHeightMm,
          maxGrossWeightGrams:BigInt(input.maxGrossWeightGrams),minChargeableWeightGrams:BigInt(input.minChargeableWeightGrams),maxChargeableWeightGrams:BigInt(input.maxChargeableWeightGrams),
          maxQuoteAmountRial:BigInt(input.maxQuoteAmountRial),ratingBasis:input.ratingBasis,volumetricDivisorCm3PerKg:input.volumetricDivisorCm3PerKg,billingRounding:'CEIL_TO_INCREMENT',
          billingIncrementGrams:input.billingIncrementGrams,reason:input.reason,actorId:context.actorId,requestId:context.requestId,commandKeyHash,commandFingerprint}});
        await tx.$executeRaw`SET CONSTRAINTS "ShippingTariffZone_tariffRevisionId_fkey", "ShippingTariffCharge_tariffRevisionId_fkey" IMMEDIATE`;
        await this.audit.record({action:'shipping.tariff.draft',entityType:'shipping_tariff',entityId:next.id,actorId:context.actorId,requestId:context.requestId,
          metadata:{previousRevisionId:head?.id??null,revision:next.revision,packageRevisionId:pkg.id,geographyVersion:geography.version,zoneCount:input.zones.length,chargeCount:input.charges.length,
            sourceReferenceRecorded:true,quoteEligible:false}},tx);
        return next;
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000,maxWait:2000})});
      return {data:{tariff:summary(row)}};
    }catch(error){return this.fail(error);}
  }
  private fail(error:unknown):never{
    if(error instanceof HttpException)throw error;
    if(error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code==='P2004'||(error.code==='P2010'&&['23514','23503','23001','55P03'].includes(String(error.meta?.code)))))throw conflict();
    throw unavailable();
  }
}
