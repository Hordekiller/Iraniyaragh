import { randomUUID, randomBytes } from 'node:crypto';
import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { aggregateAlertReports,aggregateMarketingReports,reconcileMarketingReports } from './newsletter-sms-report';

describe('marketing SMS report real database evidence', () => {
  const db=new PrismaService();
  const id='sms-report-fixture-'+randomUUID();
  const campaignId=id+'-campaign';
  const now=new Date();
  const claim=new Date(now.getTime()-180_000);
  let connected=false;
  beforeAll(async()=>{
    assertIsolatedTestDatabase({databaseUrl:process.env.DATABASE_URL,nodeEnvironment:process.env.NODE_ENV});
    await db.$connect();connected=true;
    await db.user.create({data:{id,mobile:'+989'+(BigInt('0x'+randomUUID().replaceAll('-',''))%1_000_000_000n).toString().padStart(9,'0'),status:'ACTIVE'}});
    await db.inboxCampaign.create({data:{id:campaignId,title:'fixture',body:'fixture',channel:'SMS',maxRecipients:2,budgetIrr:2400,startsAt:claim,endsAt:now}});
    for(const n of [1,2]) await db.newsletterDelivery.create({data:{id:id+'-'+n,userId:id,campaignId,sourceKey:'sms-report-'+n,channel:'SMS',status:'SUBMITTED',consentGeneration:1,content:'fixture',expiresAt:now,claimedAt:claim,completedAt:claim,estimatedMaxCostIrr:1200,unsubscribeTokenHash:randomBytes(32).toString('hex'),providerMessageId:String(123+n),providerPackId:'00000000-0000-4000-8000-000000000001'}});
    await db.newsletterDelivery.create({data:{id:id+'-alert',userId:id,sourceKey:'sms-report-alert',channel:'SMS',status:'SUBMITTED',consentGeneration:1,content:'fixture',expiresAt:now,claimedAt:claim,completedAt:claim,estimatedMaxCostIrr:1200,unsubscribeTokenHash:randomBytes(32).toString('hex'),providerMessageId:'567',providerPackId:'00000000-0000-4000-8000-000000000001'}});
    await db.$executeRaw`UPDATE "NewsletterDelivery" SET "reportState"='accepted',"reportLineNumber"=456,"reportNextCheckAt"=${claim} WHERE id=${id+'-1'}`;
  });
  afterAll(async()=>{
    if(!connected)return;
    await db.newsletterDelivery.deleteMany({where:{userId:id}});
    await db.inboxCampaign.deleteMany({where:{id:campaignId}});
    await db.user.deleteMany({where:{id}});
    await db.$executeRaw`UPDATE "SmsDeliveryPollLease" SET "nextPollAt"='1970-01-01' WHERE id='marketing-dlr'`;
    await db.$disconnect();
  });
  it('only one concurrent poll claims a report; unmatched legacy stays unknown and provider decimal is exact',async()=>{
    const read=vi.fn().mockResolvedValue({status:'reported',state:'handset_delivered',cost:'10.12345678'});
    await Promise.all([reconcileMarketingReports(db,{apiKey:'fixture-only',timeoutMs:100},now,read),reconcileMarketingReports(db,{apiKey:'fixture-only',timeoutMs:100},now,read)]);
    expect(read).toHaveBeenCalledOnce();
    expect(await aggregateMarketingReports(db,[campaignId])).toEqual([{campaignId,handsetDelivered:1,handsetNotDelivered:0,carrierPending:0,reportUnknown:1,providerCostCount:1,providerCostTotal:'10.12345678'}]);
    expect(await aggregateAlertReports(db,now,false)).toMatchObject({submitted:1,reportUnknown:1,providerCostTotal:null,reportEnabled:false});
    const statuses=await db.newsletterDelivery.findMany({where:{userId:id},select:{status:true}});
    expect(statuses.every(row=>row.status==='SUBMITTED')).toBe(true);
    await expect(db.$executeRaw`UPDATE "NewsletterDelivery" SET "providerReportedCost"=-1 WHERE id=${id+'-1'}`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "NewsletterDelivery" SET "reportCheckCount"=9 WHERE id=${id+'-1'}`).rejects.toThrow();
  });
});
