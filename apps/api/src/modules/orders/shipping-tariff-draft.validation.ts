import { BadRequestException } from '@nestjs/common';
import type { ShippingClass, ShippingTariffFormula, ShippingTariffChargeTreatment, ShippingTariffRatingBasis } from '@prisma/client';

const MAX_INT = 2147483647;
const MAX_IRR = 9223372036854775807n;
const invalid = (): never => { throw new BadRequestException({ code: 'INVALID_TARIFF_DRAFT', message: 'A complete bounded tariff draft with explicit evidence and current revisions is required.' }); };
function exact(raw: unknown, keys: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid();
  const v = raw as Record<string, unknown>;
  if (Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v, k))) invalid();
  return v;
}
function str(raw: unknown, max: number, pattern?: RegExp) {
  if (typeof raw !== 'string' || raw.length < 1 || raw.length > max || raw.trim() !== raw || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(raw) || (pattern && !pattern.test(raw))) return invalid();
  return raw;
}
function integer(raw: unknown, max = MAX_INT) {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > max) return invalid();
  return raw;
}
function decimal(raw: unknown, zero = false) {
  const value = str(raw, 19, /^(0|[1-9]\d*)$/);
  const number = BigInt(value);
  if (number > MAX_IRR || (!zero && number === 0n)) invalid();
  return value;
}
function date(raw: unknown) {
  const value = str(raw, 24, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  const d = new Date(value);
  if (!Number.isFinite(d.getTime()) || d.toISOString() !== value) invalid();
  return value;
}
function values(raw: unknown, max: number, min = 1): unknown[] {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) return invalid();
  return raw;
}
function oneOf<T extends string>(raw: unknown, list: readonly T[]): T {
  if (typeof raw !== 'string' || !list.includes(raw as T)) invalid();
  return raw as T;
}
const cmp = (a: string,b: string) => a < b ? -1 : a > b ? 1 : 0;
const unique = (values: string[]) => { if (new Set(values).size !== values.length) invalid(); };
const geoId = (v: unknown) => str(v, 40, /^[A-Za-z0-9_-]+$/);
const packageCode = (v: unknown) => str(v, 64, /^[a-z0-9][a-z0-9_-]*$/);
export const tariffId = (v: unknown) => str(v, 128, /^[A-Za-z0-9_-]+$/);
export const methodCode = (v: unknown) => str(v, 64, /^[a-z][a-z0-9-]*$/);
export type TariffSelection = {methodCode:string;packageCode:string;originProvinceId:string;originCityId:string};
function selection(v:Record<string,unknown>):TariffSelection{
  return {methodCode:methodCode(v.methodCode),packageCode:packageCode(v.packageCode),originProvinceId:geoId(v.originProvinceId),originCityId:geoId(v.originCityId)};
}
export function tariffReference(raw:unknown):TariffSelection{
  return selection(exact(raw,['methodCode','packageCode','originProvinceId','originCityId']));
}

const classes: readonly ShippingClass[] = ['STANDARD','HEAVY','LONG','BULKY','FRAGILE','FREIGHT_ONLY'];
const formulas: readonly ShippingTariffFormula[] = ['TIER_TOTAL','BASE_PLUS_TIER'];
const treatments: readonly ShippingTariffChargeTreatment[] = ['CARRIER_INCLUDED','SEPARATE'];
const ratingBases: readonly ShippingTariffRatingBasis[] = ['ACTUAL_ONLY','MAX_ACTUAL_VOLUMETRIC'];
export function tariffDraft(raw: unknown) {
  const v = exact(raw, ['methodCode','packageCode','originProvinceId','originCityId','expectedRevision','expectedMethodPolicyRevision','expectedPackageRevisionId',
    'expectedGeographyVersion','expectedGeographySnapshotSha256','sourceReference','startsAt','endsAt','allowedClasses','maxOuterLengthMm','maxOuterWidthMm','maxOuterHeightMm',
    'maxGrossWeightGrams','minChargeableWeightGrams','maxChargeableWeightGrams','maxQuoteAmountRial','ratingBasis','volumetricDivisorCm3PerKg','billingIncrementGrams','zones','charges','reason']);
  const startsAt = date(v.startsAt), endsAt = date(v.endsAt);
  if (startsAt >= endsAt) invalid();
  const allowedClasses = values(v.allowedClasses, classes.length).map(x => oneOf(x, classes)).sort(cmp); unique(allowedClasses);
  const minChargeableWeightGrams = decimal(v.minChargeableWeightGrams), maxChargeableWeightGrams = decimal(v.maxChargeableWeightGrams), maxQuoteAmountRial = decimal(v.maxQuoteAmountRial);
  if (BigInt(minChargeableWeightGrams) > BigInt(maxChargeableWeightGrams)) invalid();
  const ratingBasis = oneOf(v.ratingBasis, ratingBases);
  const divisor = v.volumetricDivisorCm3PerKg === null ? null : integer(v.volumetricDivisorCm3PerKg);
  if ((ratingBasis === 'ACTUAL_ONLY') !== (divisor === null)) invalid();
  const charges = values(v.charges,64,0).map(rawCharge => {
    const c=exact(rawCharge,['key','treatment','amountRial','approvalReference']);
    const key = str(c.key,64,/^(PACKAGING|INSURANCE|ADDITIONAL:[A-Z0-9_-]{1,48})$/);
    if (key === 'ADDITIONAL:PACKAGING' || key === 'ADDITIONAL:INSURANCE') invalid();
    const treatment=oneOf(c.treatment,treatments);
    const amountRial = c.amountRial === null ? null : decimal(c.amountRial);
    if ((treatment === 'CARRIER_INCLUDED') !== (amountRial === null)) invalid();
    return { key,treatment,amountRial,approvalReference:str(c.approvalReference,160) };
  }).sort((a,b)=>cmp(a.key,b.key));
  unique(charges.map(c=>c.key));
  if (charges.filter(c=>c.treatment==='SEPARATE').length>32 || charges.filter(c=>c.treatment==='CARRIER_INCLUDED').length>32) invalid();
  const fees=charges.reduce((n,c)=>n+BigInt(c.amountRial??'0'),0n);
  if(fees>BigInt(maxQuoteAmountRial)) invalid();
  const destinations: string[]=[];
  const zones=values(v.zones,64).map(rawZone=>{
    const z=exact(rawZone,['code','formula','baseRateRial','destinations','tiers']);
    const formula=oneOf(z.formula,formulas);
    const baseRateRial=z.baseRateRial===null?null:decimal(z.baseRateRial,true);
    if ((formula==='TIER_TOTAL')!==(baseRateRial===null)) invalid();
    const routes=values(z.destinations,5000).map(route=>{
      const r=exact(route,['provinceId','cityId']); const provinceId=geoId(r.provinceId),cityId=geoId(r.cityId);
      destinations.push(JSON.stringify([provinceId,cityId])); if(destinations.length>5000) invalid();
      return {provinceId,cityId};
    }).sort((a,b)=>cmp(a.provinceId,b.provinceId)||cmp(a.cityId,b.cityId));
    const tiers=values(z.tiers,100).map(tier=>{
      const t=exact(tier,['upperInclusiveGrams','rateRial']);
      const upperInclusiveGrams=decimal(t.upperInclusiveGrams), rateRial=decimal(t.rateRial,true);
      const carrier=BigInt(baseRateRial??'0')+BigInt(rateRial);
      if(BigInt(upperInclusiveGrams)<BigInt(minChargeableWeightGrams)||BigInt(upperInclusiveGrams)>BigInt(maxChargeableWeightGrams)||carrier<=0n||carrier+fees>BigInt(maxQuoteAmountRial)) invalid();
      return {upperInclusiveGrams,rateRial};
    }).sort((a,b)=>BigInt(a.upperInclusiveGrams)<BigInt(b.upperInclusiveGrams)?-1:BigInt(a.upperInclusiveGrams)>BigInt(b.upperInclusiveGrams)?1:0);
    unique(tiers.map(t=>t.upperInclusiveGrams));
    if(tiers[tiers.length-1].upperInclusiveGrams!==maxChargeableWeightGrams) invalid();
    return {code:geoId(z.code),formula,baseRateRial,destinations:routes,tiers};
  }).sort((a,b)=>cmp(a.code,b.code));
  unique(zones.map(z=>z.code));unique(destinations);
  return {...selection(v),expectedRevision:v.expectedRevision===null?null:integer(v.expectedRevision,MAX_INT-1),expectedMethodPolicyRevision:str(v.expectedMethodPolicyRevision,100,/^[A-Za-z0-9._:-]+$/),
    expectedPackageRevisionId:tariffId(v.expectedPackageRevisionId),expectedGeographyVersion:integer(v.expectedGeographyVersion),
    expectedGeographySnapshotSha256:str(v.expectedGeographySnapshotSha256,64,/^[0-9a-f]{64}$/),sourceReference:str(v.sourceReference,160),
    startsAt,endsAt,allowedClasses,maxOuterLengthMm:integer(v.maxOuterLengthMm),maxOuterWidthMm:integer(v.maxOuterWidthMm),maxOuterHeightMm:integer(v.maxOuterHeightMm),
    maxGrossWeightGrams:decimal(v.maxGrossWeightGrams),minChargeableWeightGrams,maxChargeableWeightGrams,maxQuoteAmountRial,ratingBasis,
    volumetricDivisorCm3PerKg:divisor,billingIncrementGrams:integer(v.billingIncrementGrams),zones,charges,reason:str(v.reason,500)};
}
export function tariffList(raw: unknown) {
  if (!raw||typeof raw!=='object'||Array.isArray(raw)) return invalid();
  const v=raw as Record<string,unknown>;
  if(Object.keys(v).some(k=>!['methodCode','afterPackageCode','afterOriginProvinceId','afterOriginCityId','limit'].includes(k))) invalid();
  const cursor=[v.afterPackageCode,v.afterOriginProvinceId,v.afterOriginCityId];
  if(cursor.some(x=>x!==undefined)&&cursor.some(x=>x===undefined)) invalid();
  return {methodCode:methodCode(v.methodCode),afterPackageCode:v.afterPackageCode===undefined?null:packageCode(v.afterPackageCode),
    afterOriginProvinceId:v.afterOriginProvinceId===undefined?null:geoId(v.afterOriginProvinceId),afterOriginCityId:v.afterOriginCityId===undefined?null:geoId(v.afterOriginCityId),
    limit:v.limit===undefined?20:integer(Number(str(v.limit,3,/^[1-9]\d*$/)),100)};
}
