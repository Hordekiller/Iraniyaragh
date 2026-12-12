import { describe, expect, it, vi } from 'vitest';
import { LoyaltyService } from './loyalty.service';

const now = new Date();
const policy = { version: 1, purchaseUnitIrr: 2000n, referralBonus: 4, referralFloorIrr: 8000n };
const disabled = { expectedVersion: 0, purchaseUnitIrr: null, referralBonus: null, referralFloorIrr: null };

function harness() {
  const db = {
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'buyer' }) },
    loyaltyPolicy: { findFirst: vi.fn().mockResolvedValue(policy), createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    loyaltyInvite: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn().mockResolvedValue({ code: 'a'.repeat(32) }) },
    loyaltyReferral: { findUnique: vi.fn().mockResolvedValue(null), createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    loyaltyEntry: { findMany: vi.fn().mockResolvedValue([]) }, $queryRaw: vi.fn().mockResolvedValue([]),
    order: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const transaction = { ...db, $transaction: async (cb: (tx: typeof db) => unknown) => cb(db) };
  const records = { run: async (request: { execute: (tx: typeof db) => Promise<{ response: unknown }> }) => (await request.execute(db)).response };
  const audit = { record: vi.fn() };
  return { db, audit, service: new LoyaltyService(transaction as never, records as never, audit as never) };
}

describe('loyalty commands', () => {
  it('starts disabled and rejects incomplete, noninteger and out-of-range policy values', async () => {
    const { db, service } = harness();
    db.loyaltyPolicy.findFirst.mockResolvedValue(null);
    await expect(service.policy()).resolves.toEqual({ version: 0, purchaseUnitIrr: null, referralBonus: null, referralFloorIrr: null });
    for (const data of [null, {}, { ...disabled, expectedVersion: -1 }, { ...disabled, expectedVersion: 2_147_483_647 },
      { ...disabled, purchaseUnitIrr: 5 }, { ...disabled, purchaseUnitIrr: '1.2' }, { ...disabled, purchaseUnitIrr: '9223372036854775808' },
      { ...disabled, referralBonus: 1 }, { ...disabled, referralBonus: 1.5, referralFloorIrr: '100' },
      { ...disabled, referralBonus: 0, referralFloorIrr: '100' }, { ...disabled, referralBonus: 2_147_483_648, referralFloorIrr: '100' }]) {
      expect(() => service.updatePolicy('staff', 'fixture-key', data as never)).toThrow();
    }
    expect(db.loyaltyPolicy.createMany).not.toHaveBeenCalled();
  });

  it('atomically versions staff settings and refuses stale or racing writes', async () => {
    const { db, service, audit } = harness();
    const update = { expectedVersion: 0, purchaseUnitIrr: '2000', referralBonus: 4, referralFloorIrr: '8000' };
    db.loyaltyPolicy.findFirst.mockResolvedValueOnce(null);
    await expect(service.updatePolicy('staff', 'fixture-key', update)).resolves.toMatchObject({ version: 1, purchaseUnitIrr: '2000' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'loyalty.policy.updated' }), db);
    await expect(service.updatePolicy('staff', 'fixture-stale', update)).rejects.toMatchObject({ status: 409 });
    db.loyaltyPolicy.createMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.updatePolicy('staff', 'fixture-race', { ...update, expectedVersion: 1 })).rejects.toMatchObject({ status: 409 });
  });

  it('returns only the current owner balance, code and exact point movements', async () => {
    const { db, service } = harness();
    await expect(service.account('user')).resolves.toMatchObject({ balance: '0', inviteCode: null, referralRegistered: false });
    db.loyaltyInvite.findUnique.mockResolvedValueOnce({ code: 'a'.repeat(32) });
    db.loyaltyReferral.findUnique.mockResolvedValueOnce({ customerId: 'buyer' });
    db.$queryRaw.mockResolvedValueOnce([{ points: '9007199254740993' }]);
    db.loyaltyEntry.findMany.mockResolvedValueOnce([{ id: 'entry', kind: 'REFERRAL', points: 4n, createdAt: now }]);
    await expect(service.account('user')).resolves.toMatchObject({ balance: '9007199254740993', referralRegistered: true, recent: [{ points: '4', createdAt: now.toISOString() }] });
    expect(db.loyaltyEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { customerId: 'buyer' }, take: 30 }));
    db.customer.findFirst.mockResolvedValueOnce(null);
    await expect(service.account('inactive')).rejects.toMatchObject({ status: 404 });
  });

  it('issues a reusable code and validates ownership, activity, first-order eligibility and replay', async () => {
    const { db, service } = harness();
    const { code } = await service.makeInvite('user', 'fixture-make');
    expect(code).toMatch(/^[a-f0-9]{32}$/u);
    db.loyaltyPolicy.findFirst.mockResolvedValueOnce(null);
    await expect(service.makeInvite('user', 'fixture-paused')).rejects.toMatchObject({ status: 409 });
    expect(() => service.attachInvite('user', 'fixture-invalid', 1)).toThrow();
    db.loyaltyPolicy.findFirst.mockResolvedValueOnce(null);
    await expect(service.attachInvite('user', 'fixture-disabled', code)).rejects.toMatchObject({ status: 409 });
    await expect(service.attachInvite('user', 'fixture-unknown', code)).rejects.toMatchObject({ status: 404 });
    db.loyaltyInvite.findUnique.mockResolvedValueOnce({ customerId: 'buyer', customer: { status: 'ACTIVE' } })
      .mockResolvedValueOnce({ customerId: 'inviter', customer: { status: 'INACTIVE' } })
      .mockResolvedValue({ customerId: 'inviter', customer: { status: 'ACTIVE' } });
    await expect(service.attachInvite('user', 'fixture-self', code)).rejects.toMatchObject({ status: 404 });
    await expect(service.attachInvite('user', 'fixture-inactive', code)).rejects.toMatchObject({ status: 404 });
    db.order.findFirst.mockResolvedValueOnce({ id: 'existing' });
    await expect(service.attachInvite('user', 'fixture-after-order', code)).rejects.toMatchObject({ status: 409 });
    db.loyaltyReferral.findUnique.mockResolvedValueOnce({ inviterId: 'someone-else' }).mockResolvedValueOnce({ inviterId: 'inviter' });
    await expect(service.attachInvite('user', 'fixture-reassign', code)).rejects.toMatchObject({ status: 409 });
    await expect(service.attachInvite('user', 'fixture-existing', code)).resolves.toEqual({ registered: true });
    db.loyaltyReferral.createMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.attachInvite('user', 'fixture-concurrent', code)).rejects.toMatchObject({ status: 409 });
    await expect(service.attachInvite('user', 'fixture-valid', code.toUpperCase())).resolves.toEqual({ registered: true });
  });
});
