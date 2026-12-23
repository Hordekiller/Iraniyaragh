import 'reflect-metadata';
import {Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {describe,expect,it} from 'vitest';
import {ShippingTariffReviewModule} from './shipping-tariff-review.module';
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
