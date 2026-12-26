import { afterEach,expect,it,vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { CheckoutService } from './checkout.service';
import type { ShippingQuotePort } from './shipping-quote.port';

const url='postgresql://fixture:fixture@127.0.0.1:5432/shipping_dynamic_consumption_test?schema=public';
const input={shippingQuoteId:'fixture',address:{provinceCode:'TEST',city:'Fixture',address:'Fixture Street',postalCode:'1234567890',recipient:'Fixture',mobile:'09120000000'}};

const invoke=(env:Record<string,string|undefined>,hash='a'.repeat(64),rows:unknown[]=[])=>{
 for(const [k,v] of Object.entries({NODE_ENV:'test',SHIPPING_DYNAMIC_CONSUMPTION_TEST:'1',DATABASE_URL:url,...env}))vi.stubEnv(k,v);
 const query=vi.fn(async()=>rows),customer=vi.fn();
 const transaction=vi.fn(async(fn:(tx:unknown)=>Promise<unknown>)=>fn({$queryRaw:query}));
 const prisma={$transaction:transaction,customer:{findUnique:customer}} as unknown as PrismaService;
 const quotes:ShippingQuotePort={previewForUser:vi.fn(),requireValidQuote:vi.fn(),dynamicCheckoutRehearsal:{acknowledgementFingerprint:hash,recordAcknowledgement:vi.fn()}};
 return {promise:new CheckoutService(prisma,{} as AuditLogService,quotes).createForUser('user',input,'key','request'),customer,transaction,query};
};
afterEach(()=>vi.unstubAllEnvs());

it('rejects disabled or misdirected rehearsal before any customer or DB access',async()=>{
 const invalid: Record<string,string|undefined>[]=[{NODE_ENV:'production'},{SHIPPING_DYNAMIC_CONSUMPTION_TEST:'0'},{DATABASE_URL:undefined},{DATABASE_URL:'broken'},{DATABASE_URL:url.replace('127.0.0.1','localhost')},{DATABASE_URL:url.replace(':5432','')},{DATABASE_URL:url.replace('shipping_dynamic_consumption_test','another')},{DATABASE_URL:url.replace('schema=public','schema=other')}];
 for(const env of invalid){
  const r=invoke(env);await expect(r.promise).rejects.toMatchObject({status:409,response:{code:'SHIPPING_QUOTE_CHANGED'}});expect(r.transaction).not.toHaveBeenCalled();expect(r.customer).not.toHaveBeenCalled();
 }
 const r=invoke({},'invalid');await expect(r.promise).rejects.toMatchObject({status:409});expect(r.transaction).not.toHaveBeenCalled();
});

it('checks actual connection, not merely fixture-shaped URL',async()=>{
 for(const rows of [[],[{db:'another',address:'127.0.0.1'}],[{db:'shipping_dynamic_consumption_test',address:null}],[{db:'shipping_dynamic_consumption_test',address:'10.0.0.1'}]]){
  const r=invoke({},'a'.repeat(64),rows);await expect(r.promise).rejects.toMatchObject({status:409,response:{code:'SHIPPING_QUOTE_CHANGED'}});expect(r.query).toHaveBeenCalledTimes(1);expect(r.customer).not.toHaveBeenCalled();
 }
});
