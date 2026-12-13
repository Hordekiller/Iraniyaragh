import { BadRequestException, ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CheckoutAddress, DeliveryGeographyAdmin, DeliveryGeographyUpdate, DeliveryProvince } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';

import { DELIVERY_DESTINATION_ID } from './checkout-address';
const provinceCode = /^[A-Z0-9_-]{1,32}$/u;
const invalid = () => new BadRequestException({ code: 'INVALID_REQUEST', message: 'Invalid delivery geography reference.' });

function nameOf(value: unknown) {
  if (typeof value !== 'string') throw invalid();
  if (/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)) throw invalid();
  const name = value.normalize('NFKC').trim().replace(/ +/gu, ' ');
  if (!name || name.length > 100) throw invalid();
  return name;
}

export function validateDeliveryGeography(input: DeliveryGeographyUpdate): DeliveryGeographyUpdate {
  if (!input || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 ||
    typeof input.sourceUrl !== 'string' || input.sourceUrl.length > 500 || !Array.isArray(input.provinces) ||
    input.provinces.length < 1 || input.provinces.length > 64) throw invalid();
  const source = URL.parse(input.sourceUrl);
  if (!source || source.protocol !== 'https:' || source.username || source.password || source.search || source.hash) throw invalid();

  const provinceIds = new Set<string>();
  const provinceCodes = new Set<string>();
  const cityIds = new Set<string>();
  const provinces = input.provinces.map(province => {
    if (!province || typeof province.id !== 'string' || !DELIVERY_DESTINATION_ID.test(province.id) ||
      typeof province.code !== 'string' || !provinceCode.test(province.code) || provinceIds.has(province.id) ||
      provinceCodes.has(province.code) || !Array.isArray(province.cities) || province.cities.length < 1 ||
      province.cities.length > 1000) throw invalid();
    provinceIds.add(province.id);
    provinceCodes.add(province.code);
    const cities = province.cities.map(city => {
      if (!city || typeof city.id !== 'string' || !DELIVERY_DESTINATION_ID.test(city.id) || cityIds.has(city.id) ||
        cityIds.size >= 5000) throw invalid();
      cityIds.add(city.id);
      return { id: city.id, name: nameOf(city.name), ...(city.county === undefined ? {} : { county: nameOf(city.county) }) };
    });
    return { id: province.id, code: province.code, name: nameOf(province.name), cities };
  });
  return { expectedVersion: input.expectedVersion, sourceUrl: input.sourceUrl, provinces };
}

export async function latestDeliveryGeography(db: Prisma.TransactionClient): Promise<DeliveryGeographyAdmin> {
  const row = await db.deliveryGeographyRevision.findFirst({ orderBy: { version: 'desc' } });
  return row
    ? { version: row.version, sourceUrl: row.sourceUrl, provinces: row.provinces as unknown as DeliveryProvince[] }
    : { version: 0, sourceUrl: null, provinces: [] };
}

export async function verifyDeliveryDestination(db: Prisma.TransactionClient, address: CheckoutAddress): Promise<CheckoutAddress> {
  if (!address.destination) return address;
  const current = await latestDeliveryGeography(db);
  const province = current.provinces.find(row => row.id === address.destination?.provinceId && row.code === address.provinceCode);
  const city = province?.cities.find(row => row.id === address.destination?.cityId);
  if (address.destination.version !== current.version) {
    throw new ConflictException({ code: 'SHIPPING_QUOTE_CHANGED', message: 'The destination reference changed. Confirm the delivery city again.' });
  }
  if (!province || !city || city.name !== address.city) {
    throw new UnprocessableEntityException({ code: 'INVALID_REQUEST', message: 'Confirm the delivery city from the current destination list.' });
  }
  return address;
}

@Injectable()
export class DeliveryGeographyService {
  constructor(private readonly prisma: PrismaService, private readonly commands: CatalogIdempotencyService, private readonly audit: AuditLogService) {}

  current(): Promise<DeliveryGeographyAdmin> {
    return latestDeliveryGeography(this.prisma);
  }

  async publish(actorId: string, requestId: string, key: string, raw: DeliveryGeographyUpdate): Promise<DeliveryGeographyAdmin> {
    const input = validateDeliveryGeography(raw);
    return this.commands.run({
      actorId, scope: 'shipping.geography.publish', key, payload: input,
      execute: async tx => {
        const current = await latestDeliveryGeography(tx);
        if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'Reload the current destination reference.' });
        const version = current.version + 1;
        await tx.deliveryGeographyRevision.create({ data: { version, sourceUrl: input.sourceUrl, provinces: input.provinces } });
        await this.audit.record({ action: 'shipping.geography.published', entityType: 'DeliveryGeographyRevision', entityId: String(version),
          actorId, requestId, after: { version, provinceCount: input.provinces.length, cityCount: input.provinces.reduce((count, province) => count + province.cities.length, 0) } }, tx);
        return { response: { version, sourceUrl: input.sourceUrl, provinces: input.provinces } };
      },
    });
  }
}
