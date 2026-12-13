import type { CheckoutAddress, DeliveryGeographyUpdate } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import type { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { DeliveryGeographyController } from './delivery-geography.controller';
import { DeliveryGeographyService, latestDeliveryGeography, validateDeliveryGeography, verifyDeliveryDestination } from './delivery-geography.service';

const draft: DeliveryGeographyUpdate = {
  expectedVersion: 0,
  sourceUrl: 'https://reference.example.test/geography',
  provinces: [{ id: 'province-23', code: 'TEH', name: 'تهران', cities: [{ id: 'city-2301', name: ' تهران ', county: 'تهران' }] }],
};
const canonical = validateDeliveryGeography(draft);

function harness() {
  const revisions = {
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue(undefined),
  };
  const tx = { deliveryGeographyRevision: revisions } as unknown as Prisma.TransactionClient;
  const commands = {
    run: vi.fn(async ({ execute }: { execute: (client: Prisma.TransactionClient) => Promise<{ response: unknown }> }) => (await execute(tx)).response),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new DeliveryGeographyService(tx as PrismaService, commands as unknown as CatalogIdempotencyService, audit as unknown as AuditLogService);
  return { revisions, tx, commands, audit, service };
}

describe('delivery reference validation', () => {
  it('keeps confirmed IDs and normalizes labels without merging distinct cities', () => {
    const cities = [...draft.provinces[0]!.cities, { id: 'another-city', name: ' تهران', county: 'شهرستان دیگر' }];
    expect(validateDeliveryGeography({ ...draft, provinces: [{ ...draft.provinces[0]!, cities }] }).provinces[0]?.cities)
      .toEqual([{ id: 'city-2301', name: 'تهران', county: 'تهران' }, { id: 'another-city', name: 'تهران', county: 'شهرستان دیگر' }]);
  });

  it.each([
    { ...draft, expectedVersion: -1 },
    { ...draft, sourceUrl: 'http://reference.example.test' },
    { ...draft, sourceUrl: 'https://credential@reference.example.test' },
    { ...draft, sourceUrl: 'https://reference.example.test/?query=1' },
    { ...draft, provinces: [] },
    { ...draft, provinces: [...draft.provinces, ...draft.provinces] },
    { ...draft, provinces: [{ ...draft.provinces[0]!, name: 'تهران\u202e' }] },
    { ...draft, provinces: [{ ...draft.provinces[0]!, cities: [{ id: 'invalid city', name: 'تهران' }] }] },
    { ...draft, provinces: [{ ...draft.provinces[0]!, cities: [draft.provinces[0]!.cities[0]!, draft.provinces[0]!.cities[0]!] }] },
  ])('rejects invalid metadata and duplicate or unsafe destinations (%#)', (input) => {
    expect(() => validateDeliveryGeography(input)).toThrow('Invalid delivery geography reference.');
  });
});

describe('delivery reference publication and checkout verification', () => {
  it('publishes only through the audited versioned command and removes source metadata from the public projection', async () => {
    const { revisions, audit, service, commands } = harness();
    const controller = new DeliveryGeographyController(service);
    expect(await controller.current()).toEqual({ data: { version: 0, provinces: [] } });
    const result = await controller.publish({ userId: 'staff' } as AuthPrincipalContext, 'registry-key-123', draft);
    expect(commands.run).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'staff', scope: 'shipping.geography.publish', key: 'registry-key-123' }));
    const persisted = { version: 1, sourceUrl: canonical.sourceUrl, provinces: canonical.provinces };
    expect(result.data).toEqual(persisted);
    expect(revisions.create).toHaveBeenCalledWith({ data: persisted });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'shipping.geography.published', after: { version: 1, provinceCount: 1, cityCount: 1 } }), expect.any(Object));
    revisions.findFirst.mockResolvedValue(persisted);
    expect((await controller.readAdmin()).data.sourceUrl).toBe(canonical.sourceUrl);
    expect(await controller.current()).toEqual({ data: { version: 1, provinces: canonical.provinces } });
    await expect(service.publish('staff', 'request', 'another-key-123', draft)).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
    expect(revisions.create).toHaveBeenCalledOnce();
  });

  it('keeps legacy addresses unassigned and checks version, province code, city ID and city label together', async () => {
    const { revisions, tx } = harness();
    const legacy: CheckoutAddress = { provinceCode: 'TEH', city: 'تهران', address: 'نشانی آزمون', postalCode: '1234567890', recipient: 'گیرنده آزمون', mobile: '09120000000' };
    expect(await verifyDeliveryDestination(tx, legacy)).toEqual(legacy);
    expect(revisions.findFirst).not.toHaveBeenCalled();
    revisions.findFirst.mockResolvedValue({ version: 1, sourceUrl: canonical.sourceUrl, provinces: canonical.provinces });
    expect((await latestDeliveryGeography(tx)).version).toBe(1);
    const confirmed = { ...legacy, destination: { version: 1, provinceId: 'province-23', cityId: 'city-2301' } };
    expect(await verifyDeliveryDestination(tx, confirmed)).toEqual(confirmed);
    await expect(verifyDeliveryDestination(tx, { ...confirmed, destination: { ...confirmed.destination, version: 2 } }))
      .rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    for (const invalid of [
      { ...confirmed, provinceCode: 'ALB' },
      { ...confirmed, city: 'کرج' },
      { ...confirmed, destination: { ...confirmed.destination, cityId: 'city-incorrect' } },
    ]) await expect(verifyDeliveryDestination(tx, invalid)).rejects.toMatchObject({ response: { code: 'INVALID_REQUEST' } });
  });
});
