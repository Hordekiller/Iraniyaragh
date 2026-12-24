import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
const string=(maxLength:number,pattern?:string):SchemaObject=>({type:'string',minLength:1,maxLength,...(pattern?{pattern}:{})});
const nullable=(schema:SchemaObject):SchemaObject=>({...schema,nullable:true});
const int=(maximum=2147483647):SchemaObject=>({type:'integer',minimum:1,maximum});
const en=(...values:string[]):SchemaObject=>({type:'string',enum:values});
const arr=(items:SchemaObject,maxItems:number,minItems=1):SchemaObject=>({type:'array',items,minItems,maxItems});
const obj=(properties:Record<string,SchemaObject>):SchemaObject=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const wrap=(properties:Record<string,SchemaObject>)=>obj({data:obj(properties)});
const money=string(19,'^(0|[1-9][0-9]*)$');
const positive=string(19,'^[1-9][0-9]*$');
const date:SchemaObject={type:'string',format:'date-time'};
const geo=string(40,'^[A-Za-z0-9_-]+$');
const pkg=string(64,'^[a-z0-9][a-z0-9_-]*$');
const method=string(64,'^[a-z][a-z0-9-]*$');
const sha=string(64,'^[0-9a-f]{64}$');
const policy=string(100,'^[A-Za-z0-9._:-]+$');
const rules={startsAt:date,endsAt:date,allowedClasses:arr(en('STANDARD','HEAVY','LONG','BULKY','FRAGILE','FREIGHT_ONLY'),6),
  maxOuterLengthMm:int(),maxOuterWidthMm:int(),maxOuterHeightMm:int(),maxGrossWeightGrams:positive,minChargeableWeightGrams:positive,maxChargeableWeightGrams:positive,maxQuoteAmountRial:positive,
  ratingBasis:en('ACTUAL_ONLY','MAX_ACTUAL_VOLUMETRIC'),volumetricDivisorCm3PerKg:nullable(int()),billingIncrementGrams:int()};
const zone=obj({code:geo,formula:en('TIER_TOTAL','BASE_PLUS_TIER'),baseRateRial:nullable(money),destinations:arr(obj({provinceId:geo,cityId:geo}),5000),
  tiers:arr(obj({upperInclusiveGrams:positive,rateRial:money}),100)});
const charge=obj({key:string(64),treatment:en('CARRIER_INCLUDED','SEPARATE'),amountRial:nullable(positive),approvalReference:string(160)});
const detail={sourceReference:string(160),zones:arr(zone,64),charges:arr(charge,64,0)};
const family={packageCode:pkg,originProvinceId:geo,originCityId:geo};
const summary={id:string(128),shippingMethodId:string(128),shippingMethodPolicyRevision:policy,packageRevisionId:string(128),geographyVersion:int(),geographySnapshotSha256:sha,
  ...family,...rules,revision:int(),status:en('DRAFT','APPROVED','RETIRED'),billingRounding:en('CEIL_TO_INCREMENT'),createdAt:date,quoteEligible:{type:'boolean',enum:[false]} as SchemaObject};
export const tariffSchemas={
  method,cursor:obj({afterPackageCode:pkg,afterOriginProvinceId:geo,afterOriginCityId:geo}),
  error:obj({code:string(128),message:string(500)}),
  draft:obj({methodCode:method,...family,...rules,...detail,expectedRevision:nullable(int(2147483646)),expectedMethodPolicyRevision:policy,expectedPackageRevisionId:string(128),
    expectedGeographyVersion:int(),expectedGeographySnapshotSha256:sha,reason:string(500)}),
  command:wrap({tariff:obj(summary)}),
  list:wrap({items:arr(obj(summary),100,0),nextCursor:nullable(obj({afterPackageCode:pkg,afterOriginProvinceId:geo,afterOriginCityId:geo}))}),
  reference:wrap({reference:obj({methodCode:method,shippingMethodId:string(128),methodPolicyRevision:policy,methodActive:{type:'boolean'},
    packageCode:pkg,packageRevisionId:string(128),packageRevision:int(),packageStatus:en('DRAFT','APPROVED'),
    packageLimits:obj({emptyWeightGrams:int(),maxGrossWeightGrams:int(),outerLengthMm:int(),outerWidthMm:int(),outerHeightMm:int(),
      allowedClasses:arr(en('STANDARD','HEAVY','LONG','BULKY','FRAGILE','RESTRICTED','FREIGHT_ONLY'),7)}),
    geographyVersion:int(),geographySnapshotSha256:sha,originProvinceId:geo,originCityId:geo,expectedRevision:nullable(int()),
    packageCostProvenance:en('UNAVAILABLE'),approvalAvailable:{type:'boolean',enum:[false]},quoteEligible:{type:'boolean',enum:[false]}})}),
  detail:wrap({tariff:obj({...summary,...detail,approvalReference:nullable(string(160)),recordedReason:string(500),recordedActorId:string(128)})}),
};
