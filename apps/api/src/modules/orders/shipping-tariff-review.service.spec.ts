import { expect,it,vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { ShippingTariffReviewService } from './shipping-tariff-review.service';
import type { ShippingTariffReviewPolicy } from './shipping-tariff-review.validation';

const hash='a'.repeat(64),id='draft-1',reviewer='reviewer';
const make=()=>{
 const source={id,revision:1,status:'DRAFT',shippingMethodId:'method-1',shippingMethodPolicyRevision:'fixture',shippingMethod:{isActive:true,policyRevision:'fixture'},packageRevisionId:'box-1',packageCode:'box',geographyVersion:1,geographySnapshotSha256:hash,originProvinceId:'a',originCityId:'b',actorId:'author',commandKeyHash:hash,commandFingerprint:hash,approvalReference:null,startsAt:new Date(Date.now()-1000),endsAt:new Date(Date.now()+86400000),maxQuoteAmountRial:1000n,maxGrossWeightGrams:1000n,maxChargeableWeightGrams:1000n,maxOuterLengthMm:100,maxOuterWidthMm:100,maxOuterHeightMm:100,charges:[{key:'PACKAGING',treatment:'SEPARATE',amountRial:50n}],reviewResult:null};
 const pkg={id:'box-1',status:'APPROVED',costRial:50n,actorId:'author',command:{actorId:'author',costEvidenceReference:'fixture'}};
 const geo={version:1,sha256:hash,validOrigin:true};
 const policy:ShippingTariffReviewPolicy={enabled:true,revision:'FIXTURE',maxQuoteAmountRial:2000n,maxGrossWeightGrams:2000n,maxChargeableWeightGrams:2000n,maxOuterDimensionMm:200,maxValidityDays:30,authorities:[{sourceRevisionId:id,decision:'APPROVED',reviewEvidenceSha256:hash,authorityReference:'fixture',authorityExpiresAt:new Date(Date.now()+86400000).toISOString()}]};
 const tx={shippingTariffRevision:{findUnique:vi.fn(async()=>source as unknown),findFirst:vi.fn(async()=>({id}) as unknown)},shippingPackageRevision:{findFirst:vi.fn(async()=>pkg as unknown)},$queryRaw:vi.fn().mockResolvedValueOnce([geo]).mockResolvedValueOnce([{sha256:hash}]),$executeRaw:vi.fn()};
 const db={$transaction:vi.fn(async(fn:(client:unknown)=>Promise<unknown>)=>fn(tx))} as unknown as PrismaService;
 return {source,pkg,geo,policy,tx,service:new ShippingTariffReviewService(db,{} as AuditLogService,policy)};
};

it('fails closed for stale documentary evidence before granting approval',async()=>{
 const valid=make();expect((await valid.service.inspect(id,reviewer)).data.approvalCandidate).toBe(true);
 const cases: [string,(f:ReturnType<typeof make>)=>void][]=[
 ['SOURCE_NOT_CURRENT',f=>f.tx.shippingTariffRevision.findFirst.mockResolvedValueOnce({id:'other'})],
 ['DRAFT_PROVENANCE_MISSING',f=>{f.source.commandKeyHash='';}],['DRAFT_PROVENANCE_MISSING',f=>{f.source.commandFingerprint='';}],
 ['DRAFT_NOT_APPROVABLE',f=>{f.source.endsAt=new Date(0);}],
 ['METHOD_EVIDENCE_STALE',f=>{f.source.shippingMethod.isActive=false;}],['METHOD_EVIDENCE_STALE',f=>{f.source.shippingMethod.policyRevision='other';}],
 ['PACKAGE_EVIDENCE_STALE_OR_UNDOCUMENTED',f=>f.tx.shippingPackageRevision.findFirst.mockResolvedValueOnce(null)],
 ['PACKAGE_EVIDENCE_STALE_OR_UNDOCUMENTED',f=>{f.pkg.id='other';}],['PACKAGE_EVIDENCE_STALE_OR_UNDOCUMENTED',f=>{f.pkg.status='DRAFT';}],['PACKAGE_EVIDENCE_STALE_OR_UNDOCUMENTED',f=>{f.pkg.command.actorId='other';}],['PACKAGE_EVIDENCE_STALE_OR_UNDOCUMENTED',f=>{f.pkg.command.costEvidenceReference='';}],
 ['GEOGRAPHY_EVIDENCE_STALE',f=>{f.geo.validOrigin=false;}],['GEOGRAPHY_EVIDENCE_STALE',f=>{f.geo.version=2;}],['GEOGRAPHY_EVIDENCE_STALE',f=>{f.geo.sha256='b'.repeat(64);}],
 ['PACKAGE_COST_TREATMENT_CONFLICT',f=>{f.source.charges=[];}],['PACKAGE_COST_TREATMENT_CONFLICT',f=>{f.source.charges[0].amountRial=49n;}],
 ['COMMERCIAL_BOUNDS_EXCEEDED',f=>{f.source.maxQuoteAmountRial=3000n;}],['COMMERCIAL_BOUNDS_EXCEEDED',f=>{f.source.maxGrossWeightGrams=3000n;}],['COMMERCIAL_BOUNDS_EXCEEDED',f=>{f.source.maxChargeableWeightGrams=3000n;}],['COMMERCIAL_BOUNDS_EXCEEDED',f=>{f.source.maxOuterLengthMm=300;}],['COMMERCIAL_BOUNDS_EXCEEDED',f=>{f.source.endsAt=new Date(Date.now()+32*86400000);}],
 ];
 for(const [reason,change] of cases){const f=make();change(f);expect((await f.service.inspect(id,reviewer)).data.approvalBlocker).toBe(reason);}
 const own=make();expect((await own.service.inspect(id,'author')).data.approvalBlocker).toBe('INDEPENDENT_REVIEWER_REQUIRED');
 const noAuthority=make();noAuthority.policy.authorities=[];expect((await noAuthority.service.inspect(id,reviewer)).data.approvalBlocker).toBe('COMMERCIAL_AUTHORITY_UNAVAILABLE');
});
