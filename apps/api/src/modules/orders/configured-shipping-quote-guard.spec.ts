import {afterEach,expect,it,vi} from 'vitest';
import type {Prisma} from '@prisma/client';
import type {PrismaService} from '../../database/prisma.service';
import {ConfiguredShippingQuoteAdapter} from './configured-shipping-quote.adapter';

const address={provinceCode:'TEST',city:'Fixture',address:'Fixture Street',postalCode:'1234567890',recipient:'Fixture',mobile:'09120000000'};
afterEach(()=>vi.unstubAllEnvs());

it('never falls back to a legacy fixed tariff for dynamic method while preserving unrelated fixed methods',async()=>{
 const method={code:'other',title:'Fixed',amount:500n,policyRevision:'fixture',isActive:true};
 const findUnique=vi.fn(async()=>method);
 const tx={shippingMethod:{findUnique}} as unknown as Prisma.TransactionClient;
 const adapter=new ConfiguredShippingQuoteAdapter({} as PrismaService);
 for(const [key,value] of Object.entries({SHIPPING_V2_DYNAMIC_ENABLED:'true',SHIPPING_V2_DYNAMIC_METHOD_CODE:'post',SHIPPING_V2_ORIGIN_PROVINCE_ID:'province-a',SHIPPING_V2_ORIGIN_CITY_ID:'city-a',SHIPPING_V2_COMMERCIAL_POLICY_REVISION:'fixture',SHIPPING_V2_APPROVED_TARIFF_REVISION_IDS:'tariff-1'}))vi.stubEnv(key,value);
 await expect(adapter.quoteForDraft(tx,'post',address)).rejects.toMatchObject({status:409,response:{code:'SHIPPING_UNAVAILABLE'}});
 expect(findUnique).not.toHaveBeenCalled();
 await expect(adapter.quoteForDraft(tx,'other',address)).resolves.toMatchObject({code:'other',amount:500n});
 expect(findUnique).toHaveBeenCalledWith({where:{code:'other'}});
});
