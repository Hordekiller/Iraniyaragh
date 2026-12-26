import { BadRequestException } from '@nestjs/common';
const invalid=():never=>{throw new BadRequestException({code:'INVALID_DOCUMENT_REVIEW',message:'Provide an exact review decision and bounded documentary evidence.'});};
function text(raw:unknown,max:number,pattern?:RegExp){
  if(typeof raw!=='string'||raw.length===0||raw.length>max||raw.trim()!==raw||/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(raw)||(pattern&&!pattern.test(raw)))return invalid();
  return raw;
}
function bool(raw:unknown){if(typeof raw!=='boolean')return invalid();return raw;}
export function documentReviewInput(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return invalid();
  const v=raw as Record<string,unknown>;
  const keys=['expectedReviewRevision','decision','carrierReceiptIdentifier','reviewReference','documentsInspected','nonOverlappingCostsConfirmed','documentedZeroConfirmed','reason'];
  if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))return invalid();
  const revision=v.expectedReviewRevision;
  if(revision!==null&&(typeof revision!=='number'||!Number.isInteger(revision)||revision<1||revision>=2147483647))return invalid();
  const decision=v.decision;
  if(decision!=='STAFF_DOCUMENTS_ATTESTED'&&decision!=='REJECTED')return invalid();
  const carrierReceiptIdentifier=v.carrierReceiptIdentifier===null?null:text(v.carrierReceiptIdentifier,128,/^[A-Z0-9][A-Z0-9._:-]*$/);
  const reviewReference=v.reviewReference===null?null:text(v.reviewReference,160,/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
  const documentsInspected=bool(v.documentsInspected),nonOverlappingCostsConfirmed=bool(v.nonOverlappingCostsConfirmed),documentedZeroConfirmed=bool(v.documentedZeroConfirmed);
  if(decision==='STAFF_DOCUMENTS_ATTESTED'){
    if(!carrierReceiptIdentifier||!reviewReference||!documentsInspected||!nonOverlappingCostsConfirmed)return invalid();
  }else if(carrierReceiptIdentifier!==null||documentsInspected||nonOverlappingCostsConfirmed||documentedZeroConfirmed)return invalid();
  return {expectedReviewRevision:revision,decision:decision as 'STAFF_DOCUMENTS_ATTESTED'|'REJECTED',carrierReceiptIdentifier,reviewReference,documentsInspected,nonOverlappingCostsConfirmed,documentedZeroConfirmed,reason:text(v.reason,500)};
}
