import { type INestApplication, Module, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { SupportChatAvailabilityController } from './support-chat-availability.controller';

@Module({ controllers: [SupportChatAvailabilityController] })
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
