import { afterEach, describe, expect, it, vi } from 'vitest';
import { InboxCampaignsService } from './inbox-campaigns.service';
import { NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';

const now = new Date();
const start = new Date(now.getTime() + 10_000);
const end = new Date(now.getTime() + 20_000);
const input = { title: ' عنوان ', body: ' متن ', startsAt: start.toISOString(), endsAt: end.toISOString() };
const row = { id: 'campaign', title: 'عنوان', body: 'متن', startsAt: start, endsAt: end, version: 1, delivered: 0,
  lastUserId: null, cancelledAt: null, completedAt: null };

function harness(beforeRecord?: () => void) {
  const db = {
    inboxCampaign: {
      findMany: vi.fn().mockResolvedValue([row]), findUnique: vi.fn().mockResolvedValue(row),
      create: vi.fn().mockResolvedValue(row), findUniqueOrThrow: vi.fn().mockResolvedValue({ ...row, version: 2, cancelledAt: now }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }), update: vi.fn(),
    },
    newsletterDelivery: { groupBy: vi.fn().mockResolvedValue([]) },
    inboxCampaignConsent: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
    inAppNotification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const transaction = { ...db, $transaction: async (cb: (tx: typeof db) => unknown) => cb(db) };
  const records = { run: async (request: { execute: (tx: typeof db) => Promise<{ response: unknown }> }) => { beforeRecord?.(); return (await request.execute(db)).response; } };
  const audit = { record: vi.fn() };
  return { db, audit, service: new InboxCampaignsService(transaction as never, records as never, audit as never) };
}

describe('inbox campaigns', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('distinguishes provider evidence from missing and legacy receipts under the independent reporting gate', async () => {
    const {db,service}=harness();
    const sms={...row,channel:'SMS' as const};
    const legacy={...sms,id:'legacy'};
    db.inboxCampaign.findMany.mockResolvedValue([sms,legacy,{...row,id:'in-app'}]);
    db.newsletterDelivery.groupBy.mockResolvedValue([
      {campaignId:'legacy',status:'SUBMITTED',_count:{_all:3}},
      {campaignId:row.id,status:'FAILED',_count:{_all:1}},
      {campaignId:row.id,status:'SUBMITTED',_count:{_all:5}},
    ]);
    const evidence={campaignId:row.id,handsetDelivered:2,handsetNotDelivered:1,carrierPending:1,reportUnknown:1,
      providerCostCount:2,providerCostTotal:'10.12345678'};
    db.$queryRaw.mockResolvedValue([evidence]);
    vi.stubEnv('NEWSLETTER_SMS_REPORT_ENABLED','true');
    vi.stubEnv('NODE_ENV','test');
    const disabled=await service.list();
    expect(disabled[0]).toMatchObject({submitted:5,failed:1,reportEnabled:false,handsetDelivered:2,handsetNotDelivered:1,carrierPending:1,reportUnknown:1,providerCostCount:2,providerCostTotal:'10.12345678'});
    expect(disabled[1]).toMatchObject({submitted:3,reportEnabled:false,handsetDelivered:0,handsetNotDelivered:0,carrierPending:0,reportUnknown:3,providerCostCount:0,providerCostTotal:null});
    expect(disabled[2]).not.toHaveProperty('reportEnabled');
    for (const [k,v] of Object.entries({NODE_ENV:'production',SMS_PROVIDER_MODE:'sms-ir',NEWSLETTER_SMS_ENABLED:'true',NEWSLETTER_SMS_APPROVED_POLICY_VERSION:NEWSLETTER_CONSENT_VERSION,NEWSLETTER_SMS_API_KEY:'fixture-key',NEWSLETTER_SMS_LINE_NUMBER:'12345',NEWSLETTER_SMS_MAX_RECIPIENTS:'10',NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR:'1000',NEWSLETTER_SMS_DAILY_MAX_SENDS:'10',NEWSLETTER_SMS_MIN_INTERVAL_HOURS:'24'})) vi.stubEnv(k,v);
    expect((await service.list())[0]).toMatchObject({reportEnabled:true});
    vi.stubEnv('NEWSLETTER_SMS_REPORT_ENABLED','false');
    expect((await service.list())[0]).toMatchObject({reportEnabled:false});
  });
  it('starts opted out and audits a changed choice without resetting an existing opt-in', async () => {
    const { db, audit, service } = harness();
    await expect(service.consent('user')).resolves.toEqual({ enabled: false });
    await expect(service.setConsent('user', false, 'fixture-opt-out')).resolves.toEqual({ enabled: false });
    expect(db.inboxCampaignConsent.upsert).not.toHaveBeenCalled();
    await expect(service.setConsent('user', true, 'fixture-opt-in')).resolves.toEqual({ enabled: true });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'inbox_campaign.consent.updated' }), db);
    db.inboxCampaignConsent.findUnique.mockResolvedValue({ optedInAt: now });
    await expect(service.consent('user')).resolves.toEqual({ enabled: true });
    await service.setConsent('user', true, 'fixture-replay');
    expect(db.inboxCampaignConsent.upsert).toHaveBeenCalledTimes(1);
    await service.setConsent('user', false, 'fixture-revoked');
    expect(db.inboxCampaignConsent.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { optedInAt: null } }));
  });

  it('stores the normalized future time window and rejects invalid text and times', async () => {
    const { db, service } = harness();
    for (const bad of [{ ...input, title: '' }, { ...input, body: ' ' }, { ...input, title: 'x\ny' },
      { ...input, body: 'x\ty' }, { ...input, startsAt: 'bad' }, { ...input, startsAt: start.toISOString().slice(0, -1) },
      { ...input, endsAt: input.startsAt }]) {
      expect(() => service.schedule('staff', 'fixture-invalid', bad)).toThrow();
    }
    await expect(service.schedule('staff', 'fixture-past', { ...input, startsAt: new Date(0).toISOString() })).rejects.toMatchObject({ status: 400 });
    await expect(service.schedule('staff', 'fixture-future', input)).resolves.toMatchObject({ title: 'عنوان', body: 'متن', startsAt: input.startsAt });
    expect(db.inboxCampaign.create).toHaveBeenCalledWith({ data: { title: 'عنوان', body: 'متن', startsAt: start, endsAt: end } });
    await expect(service.list()).resolves.toEqual([expect.objectContaining({ id: row.id })]);
  });

  it('requires independent SMS campaign commissioning and rechecks it inside the write transaction', async () => {
    for (const [k,v] of Object.entries({NODE_ENV:'production',SMS_PROVIDER_MODE:'sms-ir',NEWSLETTER_SMS_ENABLED:'true',
      NEWSLETTER_SMS_APPROVED_POLICY_VERSION:NEWSLETTER_CONSENT_VERSION,NEWSLETTER_SMS_API_KEY:'fixture-key',
      NEWSLETTER_SMS_LINE_NUMBER:'12345',NEWSLETTER_SMS_MAX_RECIPIENTS:'20',NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR:'10000',
      NEWSLETTER_SMS_DAILY_MAX_SENDS:'20',NEWSLETTER_SMS_MIN_INTERVAL_HOURS:'168',
      NEWSLETTER_SMS_CAMPAIGNS_ENABLED:'false',NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE:new Date(0).toISOString()})) vi.stubEnv(k,v);
    const starts = new Date(Date.now()+60_000);
    const ends = new Date(starts.getTime()+60_000);
    const sms = { ...input, channel:'SMS' as const, startsAt:starts.toISOString(), endsAt:ends.toISOString(), maxRecipients:20, budgetIrr:200000 };
    const {db,service} = harness();
    expect(() => service.schedule('staff','before-commissioning',sms)).toThrow(/independently commissioned/);
    expect(db.inboxCampaign.create).not.toHaveBeenCalled();
    vi.stubEnv('NEWSLETTER_SMS_CAMPAIGNS_ENABLED','true');
    vi.stubEnv('NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE',new Date(Date.now()+120_000).toISOString());
    expect(() => service.schedule('staff','future-cutoff',sms)).toThrow(/independently commissioned/);
    vi.stubEnv('NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE',new Date(0).toISOString());
    const paused = harness(() => vi.stubEnv('NEWSLETTER_SMS_CAMPAIGNS_ENABLED','false'));
    await expect(paused.service.schedule('staff','pause-during-transaction',sms)).rejects.toThrow(/paused/);
    expect(paused.db.inboxCampaign.create).not.toHaveBeenCalled();
    vi.stubEnv('NEWSLETTER_SMS_CAMPAIGNS_ENABLED','true');
    const providerPaused = harness(() => vi.stubEnv('NEWSLETTER_SMS_ENABLED','false'));
    await expect(providerPaused.service.schedule('staff','provider-pause',sms)).rejects.toThrow(/paused/);
    expect(providerPaused.db.inboxCampaign.create).not.toHaveBeenCalled();
    vi.stubEnv('NEWSLETTER_SMS_ENABLED','true');
    await expect(service.schedule('staff','commissioned',sms)).resolves.toMatchObject({id:row.id});
    expect(db.inboxCampaign.create).toHaveBeenCalledWith({data:expect.objectContaining({channel:'SMS',maxRecipients:20,budgetIrr:200000})});
    expect(db.inboxCampaign.create).toHaveBeenCalledTimes(1);
  });

  it('refuses stale, missing and completed cancellations and records a confirmed cancellation', async () => {
    const { db, service } = harness();
    await expect(service.cancel('staff', '?', 1, 'fixture-invalid')).rejects.toMatchObject({ status: 404 });
    db.inboxCampaign.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...row, cancelledAt: now })
      .mockResolvedValueOnce({ ...row, completedAt: now }).mockResolvedValueOnce({ ...row, endsAt: now });
    await expect(service.cancel('staff', 'missing', 1, 'fixture-missing')).rejects.toMatchObject({ status: 404 });
    for (const label of ['cancelled', 'complete', 'expired']) {
      await expect(service.cancel('staff', row.id, 1, `fixture-${label}`)).rejects.toMatchObject({ status: 409 });
    }
    await expect(service.cancel('staff', row.id, 2, 'fixture-stale')).rejects.toMatchObject({ status: 409 });
    db.inboxCampaign.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.cancel('staff', row.id, 1, 'fixture-race')).rejects.toMatchObject({ status: 409 });
    await expect(service.cancel('staff', row.id, 1, 'fixture-valid')).resolves.toMatchObject({ version: 2, cancelledAt: now.toISOString() });
  });

  it('counts only inserted inbox entries and finishes only after all recipient batches are resolved', async () => {
    const { db, service } = harness();
    const recipients = Array.from({ length: 200 }, (_, index) => ({ userId: `buyer-${index}` }));
    db.$queryRaw.mockResolvedValueOnce([row]).mockResolvedValueOnce(recipients)
      .mockResolvedValueOnce([{ ...row, lastUserId: 'buyer-199' }]).mockResolvedValueOnce([]);
    await expect(service.dispatch(start)).resolves.toBe(1);
    expect(db.inAppNotification.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true,
      data: expect.arrayContaining([expect.objectContaining({ userId: 'buyer-0', dedupKey: 'inbox-campaign:campaign' })]) }));
    expect(db.inboxCampaign.update).toHaveBeenNthCalledWith(1, { where: { id: row.id },
      data: { lastUserId: 'buyer-199', delivered: { increment: 1 } } });
    expect(db.inboxCampaign.update).toHaveBeenNthCalledWith(2, { where: { id: row.id },
      data: { lastUserId: 'buyer-199', delivered: { increment: 0 }, completedAt: start, version: { increment: 1 } } });
  });
});
