import 'reflect-metadata';
import { Module, type FactoryProvider } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { describe,expect,it } from 'vitest';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { ShippingFinancialObservationModule } from './shipping-financial-observation.module';
import { ShippingFinancialObservationController } from './shipping-financial-observation.controller';
import { SHIPPING_FINANCIAL_OBSERVATION_POLICY } from './shipping-financial-observation.validation';

const approved = { enabled:true,approvedRevision:'fixture',gatewayEnvironment:'sandbox',amountCapRial:1000n,maxGrossWeightGrams:5000,maxOuterDimensionMm:5000 } as const;
@Module({imports:[ShippingFinancialObservationModule]}) class NoPolicyModule {}
describe('Disabled-by-default financial observation module',()=>{
  it('plain import mounts no controller and actual GET/POST return 404',async()=>{
    expect(new Reflector().get(MODULE_METADATA.CONTROLLERS,ShippingFinancialObservationModule)).toBeUndefined();
    const app=await NestFactory.create(NoPolicyModule,{logger:false});
    await app.listen(0,'127.0.0.1');
    try{
      const url=await app.getUrl();
      expect((await fetch(url+'/shipping/admin/financial-observations/report')).status).toBe(404);
      expect((await fetch(url+'/shipping/admin/financial-observations/orders/order',{method:'POST'})).status).toBe(404);
    }finally{await app.close();}
  });
  it('explicit registration requires validated policy and current configured gateway mode',()=>{
    const candidate=ShippingFinancialObservationModule.register(approved);
    expect(candidate.controllers).toEqual([ShippingFinancialObservationController]);
    const provider=(candidate.providers as FactoryProvider[]).find(p=>p.provide===SHIPPING_FINANCIAL_OBSERVATION_POLICY)!;
    for(const mode of ['live','disabled',undefined])expect(()=>provider.useFactory(new ConfigService({PAYMENT_PROVIDER_MODE:mode}))).toThrow();
    expect(provider.useFactory(new ConfigService({PAYMENT_PROVIDER_MODE:'sandbox'}))).toEqual(approved);
    const invalid=(ShippingFinancialObservationModule.register({...approved,amountCapRial:0n}).providers as FactoryProvider[]).find(p=>p.provide===SHIPPING_FINANCIAL_OBSERVATION_POLICY)!;
    expect(()=>invalid.useFactory(new ConfigService({PAYMENT_PROVIDER_MODE:'sandbox'}))).toThrow();
  });
});
