import { type INestApplication, Module, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { StorefrontContactsController } from '../catalog/storefront-contacts.controller';
import { StorefrontContactsService } from '../catalog/storefront-contacts.service';
import { SupportChatAvailabilityController } from './support-chat-availability.controller';

@Module({
  controllers: [SupportChatAvailabilityController, StorefrontContactsController],
  providers: [{ provide: StorefrontContactsService, useValue: { readPublic: async () => ({ links: [] }) } }],
})
class AvailabilityTestModule {}

let app: INestApplication;
const gates = ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'SUPPORT_CHAT_LAUNCHER_COMMISSIONED'];

beforeAll(async () => {
  app = await NestFactory.create(AvailabilityTestModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI });
  await app.listen(0, '127.0.0.1');
});
afterAll(async () => { await app?.close(); });
afterEach(() => vi.unstubAllEnvs());

it('returns only a no-store boolean without credentials and needs all exact production gates', async () => {
  const request = async (enabled: boolean) => {
    const response = await fetch((await app.getUrl()) + '/api/v1/support-chat/availability', { credentials: 'omit' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.json()).toEqual({ data: { enabled } });
  };
  vi.stubEnv('NODE_ENV', 'production');
  for (const flag of gates) vi.stubEnv(flag, undefined);
  await request(false);
  for (const flag of gates) vi.stubEnv(flag, 'true');
  await request(true);
  for (const flag of gates) {
    vi.stubEnv(flag, 'TRUE');
    await request(false);
    vi.stubEnv(flag, 'true');
  }
  vi.stubEnv('NODE_ENV', 'staging');
  await request(false);
});

it('reuses the existing anonymous contacts response with no-store only for an active launcher', async () => {
  const request = async () => await fetch((await app.getUrl()) + '/api/v1/catalog/storefront-contacts', { credentials: 'omit' });
  vi.stubEnv('NODE_ENV', 'production');
  for (const flag of gates) vi.stubEnv(flag, undefined);
  const inactive = await request();
  expect(inactive.status).toBe(200);
  expect(inactive.headers.get('cache-control')).toBe('public, max-age=15, stale-while-revalidate=30');
  expect(await inactive.json()).toEqual({ data: { links: [] } });
  for (const flag of gates) vi.stubEnv(flag, 'true');
  const active = await request();
  expect(active.status).toBe(200);
  expect(active.headers.get('cache-control')).toBe('no-store');
  expect(active.headers.get('set-cookie')).toBeNull();
  expect(await active.json()).toEqual({ data: { links: [], supportChatAvailable: true } });
});
