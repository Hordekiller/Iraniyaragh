import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
const str=(maxLength:number,pattern?:string):SchemaObject=>({type:'string',minLength:1,maxLength,...(pattern?{pattern}:{})});
const nullable=(s:SchemaObject):SchemaObject=>({...s,nullable:true});
const int=(minimum=1):SchemaObject=>({type:'integer',minimum,maximum:2147483647});
const boolean:SchemaObject={type:'boolean'};
const date:SchemaObject={type:'string',format:'date-time'};
const money=nullable(str(19,'^(0|[1-9][0-9]*)$'));
const negative:SchemaObject={type:'boolean',enum:[false]};
const status:SchemaObject={type:'string',enum:['STAFF_DOCUMENTS_ATTESTED','REJECTED']};
const obj=(properties:Record<string,SchemaObject>):SchemaObject=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const wrap=(properties:Record<string,SchemaObject>)=>obj({data:obj(properties)});
const flags={documentsInspected:boolean,nonOverlappingCostsConfirmed:boolean,documentedZeroConfirmed:boolean};
const view={id:str(128),orderId:str(128),evidenceRevisionId:str(128),revision:int(),status,...flags,createdAt:date,providerVerified:negative,financialAdjustmentAuthorized:negative};
const receipt=nullable(str(128,'^[A-Z0-9][A-Z0-9._:-]*$'));
const reference=nullable(str(160,'^[A-Za-z0-9][A-Za-z0-9._:-]*$'));
export const documentReviewSchemas={
  error:obj({code:str(128),message:str(500)}),
  input:obj({expectedReviewRevision:nullable(int()),decision:status,carrierReceiptIdentifier:receipt,reviewReference:reference,...flags,reason:str(500)}),
  command:wrap({review:obj(view)}),
  detail:wrap({evidence:obj({id:str(128),orderId:str(128),fulfillmentId:str(128),shipmentId:nullable(str(128)),revision:int(),isCurrent:boolean,
    goodsWeightGrams:int(),packagingWeightGrams:int(0),grossWeightGrams:int(),outerLengthMm:int(),outerWidthMm:int(),outerHeightMm:int(),measuredAt:date,weighingReference:str(160),
    carrier:nullable(str(80)),carrierCostRial:money,carrierCostReference:nullable(str(160)),carrierCostRecordedAt:nullable(date),packagingCostRial:money,
    packagingCostReference:nullable(str(160)),packagingCostRecordedAt:nullable(date),measurementActorId:str(128),completeCostsRecorded:boolean}),
    review:nullable(obj({...view,reviewReference:reference,carrierReceiptIdentifier:receipt,recordedReason:str(500),reviewerId:str(128)})),providerVerified:negative,financialAdjustmentAuthorized:negative}),
};
