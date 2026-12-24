import {describe,expect,it} from 'vitest';
import {requireTariffReviewPolicy,tariffReviewInput} from './shipping-tariff-review.validation';
const authority={sourceRevisionId:'draft-1',decision:'APPROVED',reviewEvidenceSha256:'a'.repeat(64),authorityReference:'private-source',authorityExpiresAt:'2027-01-01T00:00:00.000Z'} as const;
const policy={enabled:true,revision:'POLICY-1',maxQuoteAmountRial:1000n,maxGrossWeightGrams:10000n,maxChargeableWeightGrams:15000n,maxOuterDimensionMm:500,maxValidityDays:30,authorities:[authority]} as const;
describe('Independent approval and retirement inputs',()=>{
  it('takes only exact revision, hash, decision and reason',()=>{
    const input={expectedRevision:1,expectedReviewEvidenceSha256:'a'.repeat(64),decision:'APPROVED',reason:'synthetic'};
    expect(tariffReviewInput(input)).toEqual(input);
    for(const patch of [{expectedRevision:0},{expectedReviewEvidenceSha256:'fake'},{decision:'DRAFT'},{reason:' '},{authorityReference:'spoof'},{actorId:'fake'},{shippingAmount:'0'},{quoteEligible:true}]){
      expect(()=>tariffReviewInput({...input,...patch})).toThrow();
    }
  });
  it('fails closed without trusted boundaries and unique exact authority',()=>{
    expect(requireTariffReviewPolicy(policy)).toEqual(policy);
    for(const p of [null,{...policy,enabled:false},{...policy,revision:''},{...policy,maxQuoteAmountRial:0n},{...policy,maxGrossWeightGrams:-1n},
      {...policy,maxChargeableWeightGrams:'5000'},{...policy,maxOuterDimensionMm:0},{...policy,maxValidityDays:367},{...policy,authorities:[authority,authority]},
      {...policy,authorities:[{...authority,reviewEvidenceSha256:'bad'}]},{...policy,authorities:[{...authority,authorityExpiresAt:'invalid'}]}]){
        expect(()=>requireTariffReviewPolicy(p)).toThrow();
    }
    expect(requireTariffReviewPolicy({...policy,authorities:[]}).authorities).toEqual([]);
  });
});
