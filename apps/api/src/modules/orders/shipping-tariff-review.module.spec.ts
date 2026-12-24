import 'reflect-metadata';
import {Module,type FactoryProvider} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {describe,expect,it,vi} from 'vitest';
import {ShippingTariffReviewModule} from './shipping-tariff-review.module';
import {ShippingTariffReviewController} from './shipping-tariff-review.controller';
import {ShippingTariffReviewService} from './shipping-tariff-review.service';
import {SHIPPING_TARIFF_REVIEW_POLICY,type ShippingTariffReviewPolicy} from './shipping-tariff-review.validation';
import type {AuthPrincipalContext} from '../auth/auth-principal.service';
import {runWithRequestContext} from '../../common/request-context';
@Module({imports:[ShippingTariffReviewModule]}) class TestModule{}
describe('Tariff review stays unmounted',()=>{
  it('plain module registration exposes no inspection or write routes',async()=>{
    const app=await NestFactory.create(TestModule,{logger:false});await app.listen(0,'127.0.0.1');
    try{
      const url=await app.getUrl();
      expect((await fetch(url+'/settings/admin/shipping-tariff-reviews/test')).status).toBe(404);
      expect((await fetch(url+'/settings/admin/shipping-tariff-reviews/test',{method:'POST'})).status).toBe(404);
    }finally{await app.close();}
  });
});

it('registers only explicit trusted authority and validates the policy factory',()=>{
 const policy:ShippingTariffReviewPolicy={enabled:true,revision:'FIXTURE-1',maxQuoteAmountRial:1000n,maxGrossWeightGrams:1000n,maxChargeableWeightGrams:1000n,maxOuterDimensionMm:500,maxValidityDays:30,authorities:[]};
 const registered=ShippingTariffReviewModule.register(policy);
 expect(registered.module).toBe(ShippingTariffReviewModule);
 expect(registered.controllers).toEqual([ShippingTariffReviewController]);
 expect(registered.providers).toContain(ShippingTariffReviewService);
 const factory=registered.providers!.find(p=>typeof p==='object' && 'provide' in p && p.provide===SHIPPING_TARIFF_REVIEW_POLICY) as FactoryProvider;
 expect(factory.useFactory()).toEqual(policy);
 const bad=ShippingTariffReviewModule.register({...policy,maxValidityDays:0});
 const invalid=bad.providers!.find(p=>typeof p==='object' && 'provide' in p && p.provide===SHIPPING_TARIFF_REVIEW_POLICY) as FactoryProvider;
 expect(()=>invalid.useFactory()).toThrow();
});
it('forwards principal and exact request context, rejects missing idempotency key before service',async()=>{
 const service={inspect:vi.fn(async()=>({data:'inspection'})),review:vi.fn(async()=>({data:'review'}))};
 const controller=new ShippingTariffReviewController(service as unknown as ShippingTariffReviewService);
 const principal:AuthPrincipalContext={userId:'reviewer',sessionId:'session',tokenId:'token',authenticationLevel:'STAFF_MFA',authenticatedAt:new Date(),accessExpiresAt:new Date(Date.now()+60000),permissions:new Set(['shipping.tariffs.review'])};
 const input={expectedRevision:1,expectedReviewEvidenceSha256:'a'.repeat(64),decision:'APPROVED',reason:'fixture'};
 expect(await controller.inspect(principal,'draft-1')).toEqual({data:'inspection'});
 expect(service.inspect).toHaveBeenCalledWith('draft-1','reviewer');
 expect(await runWithRequestContext({requestId:'request-a',correlationId:'correlation-a',startedAt:new Date().toISOString()},()=>controller.review(principal,'draft-1','  command-a  ',input))).toEqual({data:'review'});
 expect(service.review).toHaveBeenCalledWith('draft-1',input,{actorId:'reviewer',requestId:'request-a',idempotencyKey:'command-a'});
 expect(()=>controller.review(principal,'draft-1',undefined,input)).toThrow();
 expect(service.review).toHaveBeenCalledTimes(1);
});
