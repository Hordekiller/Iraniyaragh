import 'reflect-metadata';
import {describe,expect,it,vi} from 'vitest';
import {Prisma} from '@prisma/client';
import type {PrismaService} from '../../database/prisma.service';
import type {AuditLogService} from '../audit/audit-log.service';
import {ShippingCostDocumentReviewService} from './shipping-cost-document-review.service';
import {documentReviewInput} from './shipping-cost-document-review.validation';
const accepted={expectedReviewRevision:null,decision:'STAFF_DOCUMENTS_ATTESTED',carrierReceiptIdentifier:'RECEIPT-1',reviewReference:'private-review',documentsInspected:true,
  nonOverlappingCostsConfirmed:true,documentedZeroConfirmed:false,reason:'private reason'};
const rejected={...accepted,decision:'REJECTED',carrierReceiptIdentifier:null,reviewReference:null,documentsInspected:false,nonOverlappingCostsConfirmed:false};
const context={actorId:'reviewer',requestId:'review-request',idempotencyKey:'key'};
const evidence={id:'e1',orderId:'o1',fulfillmentId:'f1',shipmentId:null,revision:1,goodsWeightGrams:100,packagingWeightGrams:10,grossWeightGrams:110,outerLengthMm:100,outerWidthMm:80,outerHeightMm:50,
  measuredAt:new Date('2026-01-01'),weighingReference:'private-scale',carrier:'Post',carrierCostRial:80n,carrierCostReference:'private-carrier',carrierCostRecordedAt:new Date('2026-01-01'),
  packagingCostRial:10n,packagingCostReference:'private-package',packagingCostRecordedAt:new Date('2026-01-01'),actorId:'physical'};
function setup(){
  const tx={$executeRaw:vi.fn(),$queryRaw:vi.fn(async()=>[{keyHash:'a'.repeat(64)}]),
    shippingCostEvidenceRevision:{findUnique:vi.fn(async()=>({...evidence})),findFirst:vi.fn(async()=>({id:'e1'}))},
    shippingCarrierReceiptClaim:{findUnique:vi.fn(),create:vi.fn(async(arg:{data:Record<string,unknown>})=>arg.data)},
    shippingCostEvidenceReview:{findUnique:vi.fn(),findFirst:vi.fn(),create:vi.fn(async(arg:{data:Record<string,unknown>})=>({...arg.data,id:'review1',createdAt:new Date('2026-01-01')}))}};
  const db={...tx,$transaction:vi.fn(async(fn:(t:typeof tx)=>unknown)=>fn(tx))};
  const audit={record:vi.fn(async(input:unknown,tx:unknown)=>{void input;void tx;})};
  return {service:new ShippingCostDocumentReviewService(db as unknown as PrismaService,audit as unknown as AuditLogService),tx,audit,db};
}
describe('documentary review input',()=>{
  it('distinguishes actual documentary attestation from rejection',()=>{
    expect(documentReviewInput(accepted).decision).toBe('STAFF_DOCUMENTS_ATTESTED');
    expect(documentReviewInput(rejected).decision).toBe('REJECTED');
  });
  it.each([{carrierReceiptIdentifier:'lowercase'},{carrierReceiptIdentifier:'https://receipt'},{carrierReceiptIdentifier:null},{reviewReference:null},{documentsInspected:false},
    {nonOverlappingCostsConfirmed:false},{expectedReviewRevision:0},{actorId:'spoof'},{carrier:'other'},{carrierCostRial:'100'},{providerVerified:true},{decision:'APPROVED'}])('rejects invalid or financial control inputs %j',patch=>expect(()=>documentReviewInput({...accepted,...patch})).toThrow());
  it('rejection cannot reserve receipt or attest any flags',()=>expect(()=>documentReviewInput({...rejected,carrierReceiptIdentifier:'RECEIPT-1'})).toThrow());
});
describe('independent documentary review',()=>{
  it('claims exact recorded carrier and receipt, records review and audit without monetary authorization',async()=>{
    const{service,tx,audit}=setup();
    const res=await service.record('o1','1',accepted,context);
    expect(res.data.review).toMatchObject({status:'STAFF_DOCUMENTS_ATTESTED',providerVerified:false,financialAdjustmentAuthorized:false,revision:1});
    expect(tx.shippingCarrierReceiptClaim.create.mock.calls[0][0].data).toMatchObject({orderId:'o1',carrier:'Post',receiptIdentifier:'RECEIPT-1',firstEvidenceId:'e1'});
    expect(JSON.stringify(res)).not.toContain('private');
    expect(JSON.stringify(audit.record.mock.calls[0][0])).not.toContain('RECEIPT-1');
    expect(JSON.stringify(audit.record.mock.calls[0][0])).not.toContain('private');
  });
  it('exact retry replays immutable review; changed key payload conflicts',async()=>{
    const{service,tx,audit}=setup();
    const first=await service.record('o1','1',accepted,context);
    tx.shippingCostEvidenceReview.findUnique.mockResolvedValue(await tx.shippingCostEvidenceReview.create.mock.results[0].value);
    expect(await service.record('o1','1',accepted,context)).toEqual(first);
    await expect(service.record('o1','1',{...accepted,reason:'other'},context)).rejects.toMatchObject({status:409});
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
  it.each(['self','stale-evidence','stale-review','unknown','missing-carrier','wrong-zero','receipt-other-order'])('rejects %s without review/audit',async scenario=>{
    const{service,tx,audit}=setup();
    if(scenario==='self')tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue({...evidence,actorId:'reviewer'});
    if(scenario==='stale-evidence')tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue({id:'new'});
    if(scenario==='stale-review')tx.shippingCostEvidenceReview.findFirst.mockResolvedValue({revision:1});
    if(scenario==='unknown')tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue({...evidence,carrierCostRial:null} as never);
    if(scenario==='missing-carrier')tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue({...evidence,carrier:null} as never);
    if(scenario==='wrong-zero')tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue({...evidence,packagingCostRial:0n});
    if(scenario==='receipt-other-order')tx.shippingCarrierReceiptClaim.findUnique.mockResolvedValue({orderId:'o2',carrier:'Post',receiptIdentifier:'RECEIPT-1'});
    await expect(service.record('o1','1',accepted,context)).rejects.toMatchObject({status:409});
    expect(tx.shippingCostEvidenceReview.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('explicit documented zero and same-order existing receipt work, rejection creates no claim',async()=>{
    const{service,tx}=setup();
    tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue({...evidence,packagingCostRial:0n});
    tx.shippingCarrierReceiptClaim.findUnique.mockResolvedValue({orderId:'o1',carrier:'Post',receiptIdentifier:'RECEIPT-1'});
    expect(await service.record('o1','1',{...accepted,documentedZeroConfirmed:true},context)).toMatchObject({data:{review:{documentedZeroConfirmed:true}}});
    expect(tx.shippingCarrierReceiptClaim.create).not.toHaveBeenCalled();
    expect(await service.record('o1','1',rejected,{...context,idempotencyKey:'other'})).toMatchObject({data:{review:{status:'REJECTED'}}});
    expect(tx.shippingCarrierReceiptClaim.create).not.toHaveBeenCalled();
  });
  it('resolves latest real measurement and review from one read-only transaction',async()=>{
    const{service,tx,audit}=setup();
    tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue({...evidence,id:'e3',revision:3} as never);
    tx.shippingCostEvidenceReview.findFirst.mockResolvedValue(null);
    const result=await service.readCurrent('o1');
    expect(result.data).toMatchObject({evidence:{id:'e3',revision:3,isCurrent:true,weighingReference:'private-scale'},review:null,providerVerified:false,financialAdjustmentAuthorized:false});
    expect(tx.shippingCostEvidenceRevision.findUnique).not.toHaveBeenCalled();
    expect(tx.shippingCostEvidenceRevision.findFirst).toHaveBeenCalledWith({where:{orderId:'o1'},orderBy:{revision:'desc'}});
    expect(tx.shippingCostEvidenceReview.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{evidenceRevisionId:'e3'}}));
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.shippingCostEvidenceReview.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('missing current measurement returns 404, never fabricates a revision',async()=>{
    const{service,tx}=setup();
    tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue(null as never);
    await expect(service.readCurrent('o1')).rejects.toMatchObject({status:404});
    expect(tx.shippingCostEvidenceReview.findFirst).not.toHaveBeenCalled();
  });
  it('reads private evidence under read-only transaction and never writes',async()=>{
    const{service,tx,audit}=setup();
    expect(await service.read('o1','1')).toMatchObject({data:{evidence:{weighingReference:'private-scale',isCurrent:true,completeCostsRecorded:true},review:null,providerVerified:false}});
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.shippingCostEvidenceReview.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('documentary review history and database refusal boundaries',()=>{
  it('preserves historical private attestation and distinguishes newer measurement, rejection and unknown cost',async()=>{
    const{service,tx,audit}=setup();
    await service.record('o1','1',accepted,context);
    const recorded=await tx.shippingCostEvidenceReview.create.mock.results[0].value;
    tx.shippingCostEvidenceRevision.findFirst.mockResolvedValue({id:'new'});
    tx.shippingCostEvidenceReview.findFirst.mockResolvedValue({...recorded,carrierReceiptClaim:{receiptIdentifier:'RECEIPT-1'}});
    expect(await service.read('o1','1')).toMatchObject({data:{evidence:{isCurrent:false,carrierCostRial:'80',completeCostsRecorded:true},
      review:{status:'STAFF_DOCUMENTS_ATTESTED',carrierReceiptIdentifier:'RECEIPT-1',reviewReference:'private-review',providerVerified:false,financialAdjustmentAuthorized:false}}});
    tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue({...evidence,carrierCostRial:null,carrierCostReference:null,carrierCostRecordedAt:null,packagingCostRial:null,packagingCostReference:null,packagingCostRecordedAt:null} as never);
    tx.shippingCostEvidenceReview.findFirst.mockResolvedValue({...recorded,status:'REJECTED',carrierReceiptClaim:null,reviewReference:null});
    expect(await service.read('o1','1')).toMatchObject({data:{evidence:{carrierCostRial:null,carrierCostRecordedAt:null,packagingCostRial:null,packagingCostRecordedAt:null,completeCostsRecorded:false},
      review:{status:'REJECTED',carrierReceiptIdentifier:null,financialAdjustmentAuthorized:false}}});
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(tx.shippingCostEvidenceReview.create).toHaveBeenCalledTimes(1);
  });
  it('never invents missing historical measurement; refuses untracked commands before transactions',async()=>{
    const{service,tx,db,audit}=setup();
    await expect(service.record('o1','1',accepted,{...context,actorId:''})).rejects.toMatchObject({status:500,response:{code:'SHIPPING_DOCUMENT_REVIEW_UNAVAILABLE'}});
    expect(db.$transaction).not.toHaveBeenCalled();
    tx.shippingCostEvidenceRevision.findUnique.mockResolvedValue(null as never);
    await expect(service.read('o1','1')).rejects.toMatchObject({status:404});
    await expect(service.record('o1','1',accepted,context)).rejects.toMatchObject({status:404,response:{code:'NOT_FOUND'}});
    expect(tx.shippingCostEvidenceReview.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('rejects carrier/receipt alias collisions within the same order',async()=>{
    for(const claim of [{orderId:'o1',carrier:'POST',receiptIdentifier:'RECEIPT-1'},{orderId:'o1',carrier:'Post',receiptIdentifier:'OTHER'}]){
      const{service,tx,audit}=setup();
      tx.shippingCarrierReceiptClaim.findUnique.mockResolvedValue(claim);
      await expect(service.record('o1','1',accepted,context)).rejects.toMatchObject({status:409});
      expect(tx.shippingCarrierReceiptClaim.create).not.toHaveBeenCalled();
      expect(tx.shippingCostEvidenceReview.create).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    }
  });
  it.each([{code:'P2004'},{code:'P2010',meta:{code:'23503'}},{code:'P2010',meta:{code:'23001'}}])('maps durable receipt integrity failure to 409 and no review/audit',async failure=>{
    const{service,tx,audit}=setup();
    tx.shippingCarrierReceiptClaim.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('private receipt integrity',{...failure,clientVersion:'6.19.3'}));
    await expect(service.record('o1','1',accepted,context)).rejects.toMatchObject({status:409,response:{code:'SHIPPING_DOCUMENT_REVIEW_CONFLICT'}});
    expect(tx.shippingCostEvidenceReview.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('fails closed when DB cannot confirm receipt identity rather than claiming unknown evidence',async()=>{
    const{service,tx,audit}=setup();
    tx.$queryRaw.mockResolvedValueOnce([{keyHash:'a'.repeat(64)}]).mockResolvedValueOnce([]);
    await expect(service.record('o1','1',accepted,context)).rejects.toMatchObject({status:500,response:{code:'SHIPPING_DOCUMENT_REVIEW_UNAVAILABLE'}});
    expect(tx.shippingCarrierReceiptClaim.create).not.toHaveBeenCalled();
    expect(tx.shippingCostEvidenceReview.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
