import { ConflictException, HttpException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma, type ShippingCostEvidenceReview, type ShippingCostEvidenceRevision } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { isPrismaTransactionConflict, withSerializableRetry } from '../../common/serializable-retry';
import { shipmentHash } from './shipment-command-utils';
import { evidenceId,evidenceRevision } from './shipping-cost-evidence.validation';
import { documentReviewInput } from './shipping-cost-document-review.validation';

const missing=()=>new NotFoundException({code:'NOT_FOUND',message:'Measurement not found for this order.'});
const conflict=()=>new ConflictException({code:'SHIPPING_DOCUMENT_REVIEW_CONFLICT',message:'Review the current measurement, independent reviewer and documentary evidence.'});
const unavailable=()=>new InternalServerErrorException({code:'SHIPPING_DOCUMENT_REVIEW_UNAVAILABLE',message:'Document review could not be confirmed; retry with the same key.'});
function reviewView(r:ShippingCostEvidenceReview){
  return {id:r.id,orderId:r.orderId,evidenceRevisionId:r.evidenceRevisionId,revision:r.revision,status:r.status,
    documentsInspected:r.documentsInspected,nonOverlappingCostsConfirmed:r.nonOverlappingCostsConfirmed,documentedZeroConfirmed:r.documentedZeroConfirmed,
    createdAt:r.createdAt.toISOString(),providerVerified:false as const,financialAdjustmentAuthorized:false as const};
}
function complete(e:ShippingCostEvidenceRevision){
  return e.carrier!==null&&e.carrierCostRial!==null&&e.packagingCostRial!==null&&e.carrierCostReference!==null&&e.packagingCostReference!==null;
}
@Injectable()
export class ShippingCostDocumentReviewService{
  constructor(@Inject(PrismaService) private readonly prisma:PrismaService,@Inject(AuditLogService) private readonly audit:AuditLogService){}
  read(orderValue:unknown,revisionValue:unknown){
    return this.readSnapshot(evidenceId(orderValue),evidenceRevision(revisionValue));
  }
  readCurrent(orderValue:unknown){
    return this.readSnapshot(evidenceId(orderValue),null);
  }
  private async readSnapshot(orderId:string,revision:number|null){
    try{
      return await this.prisma.$transaction(async tx=>{
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const evidence=revision===null
          ? await tx.shippingCostEvidenceRevision.findFirst({where:{orderId},orderBy:{revision:'desc'}})
          : await tx.shippingCostEvidenceRevision.findUnique({where:{orderId_revision:{orderId,revision}}});
        if(!evidence)throw missing();
        const latest=revision===null?evidence:await tx.shippingCostEvidenceRevision.findFirst({where:{orderId},orderBy:{revision:'desc'},select:{id:true}});
        const review=await tx.shippingCostEvidenceReview.findFirst({where:{evidenceRevisionId:evidence.id},orderBy:{revision:'desc'},include:{carrierReceiptClaim:true}});
        return {data:{evidence:{id:evidence.id,orderId,fulfillmentId:evidence.fulfillmentId,shipmentId:evidence.shipmentId,revision:evidence.revision,
          isCurrent:latest?.id===evidence.id,goodsWeightGrams:evidence.goodsWeightGrams,packagingWeightGrams:evidence.packagingWeightGrams,grossWeightGrams:evidence.grossWeightGrams,
          outerLengthMm:evidence.outerLengthMm,outerWidthMm:evidence.outerWidthMm,outerHeightMm:evidence.outerHeightMm,measuredAt:evidence.measuredAt.toISOString(),
          weighingReference:evidence.weighingReference,carrier:evidence.carrier,carrierCostRial:evidence.carrierCostRial?.toString()??null,
          carrierCostReference:evidence.carrierCostReference,carrierCostRecordedAt:evidence.carrierCostRecordedAt?.toISOString()??null,
          packagingCostRial:evidence.packagingCostRial?.toString()??null,packagingCostReference:evidence.packagingCostReference,packagingCostRecordedAt:evidence.packagingCostRecordedAt?.toISOString()??null,
          measurementActorId:evidence.actorId,completeCostsRecorded:complete(evidence)},
          review:review?{...reviewView(review),reviewReference:review.reviewReference,carrierReceiptIdentifier:review.carrierReceiptClaim?.receiptIdentifier??null,recordedReason:review.reason,reviewerId:review.actorId}:null,
          providerVerified:false as const,financialAdjustmentAuthorized:false as const}};
      },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:5000,maxWait:2000});
    }catch(error){return this.fail(error);}
  }
  async record(orderValue:unknown,revisionValue:unknown,raw:unknown,context:{actorId:string;requestId:string;idempotencyKey:string}){
    const orderId=evidenceId(orderValue),revision=evidenceRevision(revisionValue),input=documentReviewInput(raw);
    if(!context.actorId||!context.requestId||context.requestId.length>100||context.requestId==='no-request-id')throw unavailable();
    const commandKeyHash=shipmentHash(normalizeIdempotencyKey(context.idempotencyKey)),commandFingerprint=shipmentHash(JSON.stringify([orderId,revision,input]));
    try{
      const row=await withSerializableRetry({isContention:isPrismaTransactionConflict,backoffMs:25,conflictMessage:'Document review changed concurrently; reload the current measurement.',operation:()=>this.prisma.$transaction(async tx=>{
        const [hi,lo]=advisoryLockIdKey('order',orderId);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int,${lo}::int)`;
        await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id"=${orderId} FOR UPDATE`;
        const prior=await tx.shippingCostEvidenceReview.findUnique({where:{actorId_commandKeyHash:{actorId:context.actorId,commandKeyHash}}});
        if(prior){
          if(prior.commandFingerprint!==commandFingerprint)throw new ConflictException({code:'IDEMPOTENCY_CONFLICT',message:'This key belongs to a different document review.'});
          return prior;
        }
        const evidence=await tx.shippingCostEvidenceRevision.findUnique({where:{orderId_revision:{orderId,revision}}});
        if(!evidence)throw missing();
        const latest=await tx.shippingCostEvidenceRevision.findFirst({where:{orderId},orderBy:{revision:'desc'},select:{id:true}});
        if(latest?.id!==evidence.id||evidence.actorId===context.actorId)throw conflict();
        const head=await tx.shippingCostEvidenceReview.findFirst({where:{evidenceRevisionId:evidence.id},orderBy:{revision:'desc'}});
        if((head?.revision??null)!==input.expectedReviewRevision)throw conflict();
        let carrierReceiptKeyHash:string|null=null;
        if(input.decision==='STAFF_DOCUMENTS_ATTESTED'){
          if(!complete(evidence)||evidence.carrier===null||input.carrierReceiptIdentifier===null||
            input.documentedZeroConfirmed!==(evidence.carrierCostRial===0n||evidence.packagingCostRial===0n))throw conflict();
          const result=await tx.$queryRaw<{keyHash:string}[]>`SELECT shipping_carrier_receipt_key(${evidence.carrier},${input.carrierReceiptIdentifier}) AS "keyHash"`;
          carrierReceiptKeyHash=result[0]?.keyHash??null;
          if(!carrierReceiptKeyHash)throw unavailable();
          const claim=await tx.shippingCarrierReceiptClaim.findUnique({where:{keyHash:carrierReceiptKeyHash}});
          if(claim&& (claim.orderId!==orderId||claim.carrier!==evidence.carrier||claim.receiptIdentifier!==input.carrierReceiptIdentifier))throw conflict();
          if(!claim)await tx.shippingCarrierReceiptClaim.create({data:{keyHash:carrierReceiptKeyHash,orderId,firstEvidenceId:evidence.id,carrier:evidence.carrier,
            receiptIdentifier:input.carrierReceiptIdentifier,actorId:context.actorId,requestId:context.requestId}});
        }
        const review=await tx.shippingCostEvidenceReview.create({data:{orderId,evidenceRevisionId:evidence.id,revision:(head?.revision??0)+1,status:input.decision,carrierReceiptKeyHash,
          reviewReference:input.reviewReference,documentsInspected:input.documentsInspected,nonOverlappingCostsConfirmed:input.nonOverlappingCostsConfirmed,documentedZeroConfirmed:input.documentedZeroConfirmed,
          reason:input.reason,actorId:context.actorId,requestId:context.requestId,commandKeyHash,commandFingerprint}});
        await tx.$executeRaw`SET CONSTRAINTS shipping_carrier_receipt_claim_has_review IMMEDIATE`;
        await this.audit.record({action:'shipping.cost.document-review.recorded',entityType:'shipping_cost_evidence_review',entityId:review.id,actorId:context.actorId,requestId:context.requestId,
          metadata:{orderId,evidenceRevisionId:evidence.id,reviewRevision:review.revision,status:review.status,previousReviewId:head?.id??null,
            carrierReceiptClaimRecorded:carrierReceiptKeyHash!==null,providerVerified:false,financialAdjustmentAuthorized:false}},tx);
        return review;
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:5000,maxWait:2000})});
      return {data:{review:reviewView(row)}};
    }catch(error){return this.fail(error);}
  }
  private fail(error:unknown):never{
    if(error instanceof HttpException)throw error;
    if(error instanceof Prisma.PrismaClientKnownRequestError&&(error.code==='P2004'||(error.code==='P2010'&&['23514','23503','23001'].includes(String(error.meta?.code)))))throw conflict();
    throw unavailable();
  }
}
