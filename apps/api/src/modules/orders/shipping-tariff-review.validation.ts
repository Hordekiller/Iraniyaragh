import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { tariffId } from './shipping-tariff-draft.validation';

const MAX_IRR=9223372036854775807n, MAX_INT=2147483647;
const invalid=()=>new BadRequestException({code:'INVALID_TARIFF_REVIEW',message:'An exact tariff revision and documentary review fingerprint are required.'});
const disabled=()=>new ServiceUnavailableException({code:'TARIFF_REVIEW_DISABLED',message:'The trusted tariff review policy is not configured.'});
export type TariffReviewDecision='APPROVED'|'RETIRED';
const decision=(raw:unknown):raw is TariffReviewDecision=>raw==='APPROVED'||raw==='RETIRED';
const sha=(raw:unknown):raw is string=>typeof raw==='string'&&/^[0-9a-f]{64}$/.test(raw);
const opaque=(raw:unknown,max:number):raw is string=>typeof raw==='string'&&raw.length>0&&raw.length<=max&&raw.trim()===raw&&!/[\p{Cc}\p{Cf}]/u.test(raw);
const integer=(raw:unknown,max:number):raw is number=>typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=1&&raw<=max;
const positiveBigInt=(raw:unknown):raw is bigint=>typeof raw==='bigint'&&raw>0n&&raw<=MAX_IRR;
function timestamp(raw:unknown):raw is string{
  if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(raw))return false;
  const date=new Date(raw);return Number.isFinite(date.getTime())&&date.toISOString()===raw;
}
export function tariffReviewInput(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw invalid();
  const data=raw as Record<string,unknown>,keys=['expectedRevision','expectedReviewEvidenceSha256','decision','reason'];
  if(Object.keys(data).length!==keys.length||keys.some(k=>!Object.hasOwn(data,k))||
    !integer(data.expectedRevision,MAX_INT-1)||!sha(data.expectedReviewEvidenceSha256)||!decision(data.decision)||!opaque(data.reason,500))throw invalid();
  return {expectedRevision:data.expectedRevision,expectedReviewEvidenceSha256:data.expectedReviewEvidenceSha256,decision:data.decision,reason:data.reason};
}
export type TariffReviewAuthority=Readonly<{sourceRevisionId:string;decision:TariffReviewDecision;reviewEvidenceSha256:string;authorityReference:string;authorityExpiresAt:string}>;
export type ShippingTariffReviewPolicy=Readonly<{
  enabled:true; revision:string; maxQuoteAmountRial:bigint;maxGrossWeightGrams:bigint;maxChargeableWeightGrams:bigint;
  maxOuterDimensionMm:number;maxValidityDays:number;authorities:readonly TariffReviewAuthority[];
}>;
export const SHIPPING_TARIFF_REVIEW_POLICY=Symbol('SHIPPING_TARIFF_REVIEW_POLICY');

/** Commercial authority is selected by trusted server configuration, never HTTP. */
export function requireTariffReviewPolicy(raw:unknown):ShippingTariffReviewPolicy{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw disabled();
  const p=raw as Partial<ShippingTariffReviewPolicy>;
  if(p.enabled!==true||typeof p.revision!=='string'||!/^[A-Za-z0-9._:-]{1,100}$/.test(p.revision)||
    !positiveBigInt(p.maxQuoteAmountRial)||!positiveBigInt(p.maxGrossWeightGrams)||!positiveBigInt(p.maxChargeableWeightGrams)||
    !integer(p.maxOuterDimensionMm,MAX_INT)||!integer(p.maxValidityDays,366)||!Array.isArray(p.authorities)||p.authorities.length>100)throw disabled();
  const authorities:TariffReviewAuthority[]=[],seen=new Set<string>();
  for(const a of p.authorities){
    if(!a||typeof a!=='object'||!decision(a.decision)||!sha(a.reviewEvidenceSha256)||!opaque(a.authorityReference,160)||!timestamp(a.authorityExpiresAt))throw disabled();
    let sourceRevisionId:string;try{sourceRevisionId=tariffId(a.sourceRevisionId);}catch{throw disabled();}
    const key=JSON.stringify([sourceRevisionId,a.decision]);if(seen.has(key))throw disabled();seen.add(key);
    authorities.push({sourceRevisionId,decision:a.decision,reviewEvidenceSha256:a.reviewEvidenceSha256,authorityReference:a.authorityReference,authorityExpiresAt:a.authorityExpiresAt});
  }
  return {enabled:true,revision:p.revision,maxQuoteAmountRial:p.maxQuoteAmountRial,maxGrossWeightGrams:p.maxGrossWeightGrams,
    maxChargeableWeightGrams:p.maxChargeableWeightGrams,maxOuterDimensionMm:p.maxOuterDimensionMm,maxValidityDays:p.maxValidityDays,authorities};
}
