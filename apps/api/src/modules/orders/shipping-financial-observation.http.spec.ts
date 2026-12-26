import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuthGuard } from '../auth/auth.guard';
import { AuthSessionException } from '../auth/auth-session.service';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { ShippingFinancialObservationController } from './shipping-financial-observation.controller';
import { ShippingFinancialObservationService } from './shipping-financial-observation.service';
import { ShippingFinancialObservationReportService } from './shipping-financial-observation-report.service';

const base={sessionId:'session',tokenId:'token',authenticatedAt:new Date(),accessExpiresAt:new Date(Date.now()+600000)};
const principals:Record<string,AuthPrincipalContext>={
  customer:{...base,userId:'customer',authenticationLevel:'CUSTOMER_OTP',permissions:new Set()},
  reviewer:{...base,userId:'reviewer',authenticationLevel:'STAFF_MFA',permissions:new Set(['shipping.costs.attest'])},
  reader:{...base,userId:'reader',authenticationLevel:'STAFF_MFA',permissions:new Set(['shipping.costs.observe.read'])},
  writer:{...base,userId:'writer',authenticationLevel:'STAFF_MFA',permissions:new Set(['shipping.costs.observe'])},
  stale:{...base,userId:'stale',authenticationLevel:'STAFF_MFA',authenticatedAt:new Date(Date.now()-600000),permissions:new Set(['shipping.costs.observe','shipping.costs.observe.read'])},
};
const auth={resolveBearerToken:vi.fn(async(authorization?:string)=>{
  const principal=authorization?.startsWith('Bearer ')?principals[authorization.slice(7)]:undefined;
  if(!principal)throw new AuthSessionException('AUTH_SESSION_INVALID');
  return principal;
})};
const obs={history:vi.fn(async()=>({data:{items:[]}})),record:vi.fn(async()=>({data:{observation:{financialAdjustmentAuthorized:false}}}))};
const report={report:vi.fn(async()=>({data:{financialAdjustmentAuthorized:false}}))};
@Module({imports:[ApiFoundationModule],controllers:[ShippingFinancialObservationController],providers:[
  {provide:ShippingFinancialObservationService,useValue:obs},{provide:ShippingFinancialObservationReportService,useValue:report},
  {provide:AuthPrincipalService,useValue:auth},{provide:APP_GUARD,useValue:new AuthGuard(auth as unknown as AuthPrincipalService,{record:vi.fn(async()=>undefined)} as unknown as AuditLogService)},
]}) class TestModule {}
describe('Financial documentary observation authorization',()=>{
  let app:Awaited<ReturnType<typeof NestFactory.create>>,url:string;
  beforeAll(async()=>{app=await NestFactory.create(TestModule,{logger:false});app.setGlobalPrefix('api');app.enableVersioning({type:VersioningType.URI,defaultVersion:'1'});await app.listen(0,'127.0.0.1');url=await app.getUrl();});
  beforeEach(()=>vi.clearAllMocks());
  afterAll(async()=>app.close());
  function send(path:string,token?:string,method='GET',key='fixture'){
    return fetch(url+'/api/v1/shipping/admin/financial-observations/'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json','Idempotency-Key':key},...(method==='POST'?{body:'{}'}:{})});
  }
  it('reads require separate read scope and fresh MFA with no cache',async()=>{
    for(const path of ['orders/order','report']){
      expect((await send(path)).status).toBe(401);
      for(const actor of ['customer','reviewer','writer'])expect((await send(path,actor)).status).toBe(403);
      expect((await send(path,'stale')).status).toBe(401);
      const ok=await send(path,'reader');expect(ok.status).toBe(200);expect(ok.headers.get('cache-control')).toBe('no-store');
    }
    expect(obs.history).toHaveBeenCalledWith('order',{});
    expect(report.report).toHaveBeenCalledWith({});
  });
  it('writes require independent finance permission, fresh MFA and actual idempotency key',async()=>{
    for(const actor of ['customer','reviewer','reader'])expect((await send('orders/order',actor,'POST')).status).toBe(403);
    expect((await send('orders/order','stale','POST')).status).toBe(401);
    expect((await send('orders/order','writer','POST','')).status).toBe(400);
    expect(obs.record).not.toHaveBeenCalled();
    const ok=await send('orders/order','writer','POST');expect(ok.status).toBe(200);expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(obs.record).toHaveBeenCalledWith('order',{},expect.objectContaining({actorId:'writer',idempotencyKey:'fixture'}));
  });
});
