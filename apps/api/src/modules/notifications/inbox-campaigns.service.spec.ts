import { describe, expect, it, vi } from 'vitest';
import { InboxCampaignsService } from './inbox-campaigns.service';

const now = new Date();
const start = new Date(now.getTime() + 10_000);
const end = new Date(now.getTime() + 20_000);
const input = { title: ' عنوان ', body: ' متن ', startsAt: start.toISOString(), endsAt: end.toISOString() };
const row = { id: 'campaign', title: 'عنوان', body: 'متن', startsAt: start, endsAt: end, version: 1, delivered: 0,
  lastUserId: null, cancelledAt: null, completedAt: null };

function harness() {
  const db = {
    inboxCampaign: {
      findMany: vi.fn().mockResolvedValue([row]), findUnique: vi.fn().mockResolvedValue(row),
      create: vi.fn().mockResolvedValue(row), findUniqueOrThrow: vi.fn().mockResolvedValue({ ...row, version: 2, cancelledAt: now }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }), update: vi.fn(),
    },
    inboxCampaignConsent: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
    inAppNotification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const transaction = { ...db, $transaction: async (cb: (tx: typeof db) => unknown) => cb(db) };
  const records = { run: async (request: { execute: (tx: typeof db) => Promise<{ response: unknown }> }) => (await request.execute(db)).response };
  const audit = { record: vi.fn() };
  return { db, audit, service: new InboxCampaignsService(transaction as never, records as never, audit as never) };
}

describe('inbox campaigns', () => {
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
