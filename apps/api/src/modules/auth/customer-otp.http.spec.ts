import { randomBytes } from 'node:crypto';
import { Module, ValidationPipe, VersioningType, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { PrismaService } from '../../database/prisma.service';
import { SMS_PROVIDER, CUSTOMER_OTP_SMS_CONFIG } from '../notifications/sms-provider';
import { REDIS_CLIENT } from '../redis/redis.client';
import { AUTH_RUNTIME_CONFIG } from './auth.config';
import { AuthHashService } from './auth-hash.service';
import { AuthPrincipalService } from './auth-principal.service';
import { AuthSessionService } from './auth-session.service';
import { CustomerAuthController } from './customer-otp.controller';
import { CustomerOtpRequestDto } from './customer-otp.dto';
import { CustomerOtpService } from './customer-otp.service';
import { RateLimitService } from './rate-limit.service';

// Vitest does not emit Nest's decorator metadata.
Reflect.defineMetadata('design:paramtypes', [Object, CustomerOtpService, AuthSessionService, AuthPrincipalService], CustomerAuthController);
Reflect.defineMetadata('design:paramtypes', [Object, AuthHashService], RateLimitService);
Reflect.defineMetadata('design:paramtypes', [CustomerOtpRequestDto, Object], CustomerAuthController.prototype, 'requestOtp');

const persist = vi.fn();
const sendSms = vi.fn();
const redis = {
  eval: async (_script: string, _keyCount: number, key: string, ttl: string) =>
    key.startsWith('rl:v1:auth:otp-request:destination-24h:')
      ? [11, 45_600_000]
      : [1, Number(ttl)],
};

@Module({
  imports: [ApiFoundationModule],
  controllers: [CustomerAuthController],
  providers: [
    CustomerOtpService,
    RateLimitService,
    AuthHashService,
    { provide: AUTH_RUNTIME_CONFIG, useValue: { currentHashKey: { version: 1, secret: 'test-hash-secret' } } },
    { provide: AuthPrincipalService, useValue: {} },
    { provide: AuthSessionService, useValue: {} },
    { provide: PrismaService, useValue: { $transaction: persist } },
    { provide: REDIS_CLIENT, useValue: redis },
    { provide: SMS_PROVIDER, useValue: { send: sendSms } },
    { provide: CUSTOMER_OTP_SMS_CONFIG, useValue: { templateId: 1, codeParameterName: 'Code' } },
  ],
})
class CustomerOtpHttpTestModule {}

let app: INestApplication;

beforeAll(async () => {
  app = await NestFactory.create(CustomerOtpHttpTestModule, { logger: false });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
});

afterAll(async () => app?.close());

it.each([
  { client: 'CUSTOMER_WEB' },
  { client: 'CUSTOMER_NATIVE_ANDROID', instanceId: randomBytes(32).toString('base64url') },
])('reports the daily window boundary to $client before persistence or SMS', async client => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T20:06:00Z'));
  const response = await fetch(`${await app.getUrl()}/api/v1/auth/customer/otp/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobile: '+989123456789', ...client }),
  });

  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('14040');
  await expect(response.json()).resolves.toMatchObject({ code: 'RATE_LIMITED', statusCode: 429 });
  expect(persist).not.toHaveBeenCalled();
  expect(sendSms).not.toHaveBeenCalled();
});
