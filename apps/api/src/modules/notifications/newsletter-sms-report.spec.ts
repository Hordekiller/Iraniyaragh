import { describe, expect, it, vi } from 'vitest';
import { fetchMarketingReport, providerDecimal, reconcileMarketingReports, aggregateMarketingReports, marketingReportEnabled } from './newsletter-sms-report';

const config = { apiKey: 'fixture-only', timeoutMs: 100 };
const now = new Date('2026-12-26T14:00:00.000Z');
const data = { messageId: 123, lineNumber: 456, sendDateTime: now.getTime()/1000, deliveryState: 1, cost: 0.125, mobile: 'fixture-must-not-leak' };
describe('SMS.ir marketing report', () => {
  it('is separately gated and preserves exact decimal evidence without private fields', async () => {
    expect(marketingReportEnabled({})).toBe(false);
    expect(marketingReportEnabled({NEWSLETTER_SMS_REPORT_ENABLED:'true'})).toBe(true);
    const get = vi.fn(async () => Response.json({status:1,data}));
    expect(await fetchMarketingReport(config,'123',456n,now,get)).toEqual({status:'reported',state:'handset_delivered',cost:'0.125'});
    expect(get).toHaveBeenCalledWith('https://api.sms.ir/v1/send/123',expect.objectContaining({method:'GET',redirect:'error'}));
    expect(providerDecimal(123)).toBeNull();
    expect(providerDecimal(123,'123')).toBe('123');
    expect(providerDecimal('123.123456789')).toBeNull();
    expect(providerDecimal('0')).toBe('0');
  });
  it.each([{ messageId:124 },{lineNumber:457},{sendDateTime:1},{deliveryState:8},{deliveryState:null}])('rejects mismatched evidence %#', async patch => {
    expect(await fetchMarketingReport(config,'123',456n,now,async()=>Response.json({status:1,data:{...data,...patch}}))).toEqual({status:'unknown'});
  });
  it('distinguishes carrier from handset and unknown cost, rejects unsafe numeric IDs',async()=>{
    expect(await fetchMarketingReport(config,'123',456n,now,async()=>Response.json({status:1,data:{...data,deliveryState:5,cost:-1}}))).toEqual({status:'reported',state:'carrier_received',cost:null});
    expect(await fetchMarketingReport(config,'9007199254740993',456n,now,async()=>Response.json({status:1,data:{...data,messageId:9007199254740992}}))).toEqual({status:'unknown'});
    expect(await fetchMarketingReport(config,'123',456n,now,async()=>Response.json({status:20}))).toEqual({status:'rate_limited'});
    expect(await fetchMarketingReport(config,'123',456n,now,async()=>new Response('',{status:429}))).toEqual({status:'rate_limited'});
    expect(await fetchMarketingReport(config,'123',456n,now,async()=>new Response('',{status:503}))).toEqual({status:'unavailable'});
    expect(await fetchMarketingReport(config,'123',456n,now,async()=>new Response('x'.repeat(32769)))).toEqual({status:'unknown'});
  });
  it('preserves fractional values from the original JSON token rather than rounded numbers',async()=>{
    const raw = JSON.stringify({status:1,data}).replace('"cost":0.125','"cost":1234567890123456789012.12345678');
    expect(await fetchMarketingReport(config,'123',456n,now,async()=>new Response(raw))).toEqual({status:'reported',state:'handset_delivered',cost:'1234567890123456789012.12345678'});
  });
  function row() {return {id:'delivery',providerMessageId:'123',reportLineNumber:456n,claimedAt:now,reportState:'accepted',reportCheckCount:0};}
  it('consumes one lease and row attempt before a provider read, never sends',async()=>{
    const db = {$executeRaw:vi.fn().mockResolvedValue(1),$queryRaw:vi.fn().mockResolvedValue([row()])};
    const read=vi.fn().mockResolvedValue({status:'reported',state:'handset_delivered',cost:'0.125'});
    await reconcileMarketingReports(db as never,config,now,read);
    expect(db.$executeRaw).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenCalledOnce();
    expect(db.$executeRaw.mock.calls[2]).toContain('handset_delivered');
    expect(db.$executeRaw.mock.calls[2]).toContain(null);
    const contested={$executeRaw:vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0),$queryRaw:vi.fn().mockResolvedValue([row()])};
    read.mockClear(); await reconcileMarketingReports(contested as never,config,now,read);expect(read).not.toHaveBeenCalled();
    const leased={$executeRaw:vi.fn().mockResolvedValue(0),$queryRaw:vi.fn()};
    await reconcileMarketingReports(leased as never,config,now,read);expect(leased.$queryRaw).not.toHaveBeenCalled();
  });
  it('pauses global reporting after provider throttle',async()=>{
    const db={$executeRaw:vi.fn().mockResolvedValue(1),$queryRaw:vi.fn().mockResolvedValue([row(),row()])};
    const read=vi.fn().mockResolvedValue({status:'rate_limited'});
    await reconcileMarketingReports(db as never,config,now,read);
    expect(read).toHaveBeenCalledOnce();expect(db.$executeRaw.mock.calls[3]).toEqual(expect.arrayContaining([new Date(now.getTime()+15*60_000)]));
  });
  it('does not query empty campaign scopes',async()=>{
    const db={$queryRaw:vi.fn().mockResolvedValue([]),$executeRaw:vi.fn()};
    expect(await aggregateMarketingReports(db as never,[])).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    await aggregateMarketingReports(db as never,['campaign']);
    expect(db.$queryRaw).toHaveBeenCalledOnce();
  });
});
