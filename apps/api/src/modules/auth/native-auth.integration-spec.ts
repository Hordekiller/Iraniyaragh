import { randomBytes, randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { type AuthRuntimeConfig } from './auth.config';
import { AuthHashService } from './auth-hash.service';
import { AuthPermissionService } from './auth-permission.service';
import { AuthPrincipalService } from './auth-principal.service';
import { AuthSessionException, AuthSessionService } from './auth-session.service';
import { AuthTokenService } from './auth-token.service';
import { CustomerOtpService } from './customer-otp.service';
import { FakeSmsProvider } from '../notifications/fake-sms.provider';
import { type RateLimitService } from './rate-limit.service';

const runtimeConfig: AuthRuntimeConfig = Object.freeze({
  accessSigningSecret: 'integration-native-access-secret-32-bytes-minimum',
  issuer: 'iranyaragh-native-android-integration',
  audience: 'iranyaragh-browser',
  accessTokenTtlSeconds: 600,
  clockToleranceSeconds: 30,
  currentHashKey: Object.freeze({ version: 2, secret: 'integration-native-current-secret-32-bytes-minimum' }),
  previousHashKey: Object.freeze({ version: 1, secret: 'integration-native-previous-secret-32-bytes-minimum' }),
  cookies: Object.freeze({
    refreshName: '__Host-iranyaragh_refresh',
    csrfName: '__Host-iranyaragh_csrf',
    secure: true,
    sameSite: 'strict',
    path: '/',
  }),
});

function removableLimiter(): Pick<RateLimitService, 'enforce' | 'reset'> {
  return {
    enforce: async () =>
      Object.freeze({ allowed: true, limit: 1, remaining: 0, retryAfterSeconds: 0, windowSeconds: 60 }),
    reset: async () => undefined,
  };
}

describe.sequential('Native Android customer auth database integration', () => {
  const runId = String(randomInt(0, 1_000_000_000_000)).padStart(12, '0');
  const prisma = new PrismaService();
  const hashes = new AuthHashService(runtimeConfig);
  const tokens = new AuthTokenService(runtimeConfig);
  const sessions = new AuthSessionService(prisma, hashes, tokens);
  const principals = new AuthPrincipalService(prisma, tokens, new AuthPermissionService(prisma));
  const sms = new FakeSmsProvider();
  const otp = new CustomerOtpService(prisma, hashes, removableLimiter() as RateLimitService, sms, {
    templateId: 1,
    codeParameterName: 'Code',
  });
  const createdUserIds: string[] = [];
  const createdChallengeIds: string[] = [];
  let connected = false;

  const mobile = (suffix: string) => `+989${runId.slice(0, 3)}${suffix}`;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
  });

  afterAll(async () => {
    if (!connected) return;
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { actorId: { in: createdUserIds } },
          { entityId: { in: createdUserIds } },
          { entityId: { in: createdChallengeIds } },
        ],
      },
    });
    await prisma.loginAttempt.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.otpCode.deleteMany({ where: { id: { in: createdChallengeIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.$disconnect();
  });

  async function issueNativeSession(suffix: string, instanceId: string) {
    const destination = mobile(suffix);
    const issued = await otp.requestOtp(
      { mobile: destination, client: 'CUSTOMER_NATIVE_ANDROID', instanceId },
      '192.0.2.30',
    );
    createdChallengeIds.push(issued.challengeId);
    const code = sms.requests.findLast(request => request.correlationId === issued.challengeId)?.parameters.Code;
    if (!code) throw new Error('Fake SMS provider did not capture the native OTP.');

    const verified = await otp.verifyOtp(
      { challengeId: issued.challengeId, code, client: 'CUSTOMER_NATIVE_ANDROID', instanceId },
      '192.0.2.30',
    );
    if (verified.challenge.kind !== 'success' || verified.challenge.nativeInstanceId !== instanceId) {
      throw new Error('Native OTP verification did not bind the app instance.');
    }
    createdUserIds.push(verified.challenge.userId);
    const session = await sessions.createSession({
      userId: verified.challenge.userId,
      authenticationLevel: 'CUSTOMER_OTP',
      authenticatedAt: new Date(Date.now() - 1_000),
      nativeInstanceId: verified.challenge.nativeInstanceId,
      deviceName: 'Android test',
    });
    return { session, userId: verified.challenge.userId, challengeId: issued.challengeId, code };
  }

  it('persists only a keyed app-instance hash and binds the resulting native session', async () => {
    const instanceId = randomBytes(32).toString('base64url');
    const destination = mobile('000001');
    const issued = await otp.requestOtp(
      { mobile: destination, client: 'CUSTOMER_NATIVE_ANDROID', instanceId },
      '192.0.2.31',
    );
    createdChallengeIds.push(issued.challengeId);
    const storedChallenge = await prisma.otpCode.findUniqueOrThrow({ where: { id: issued.challengeId } });
    expect(storedChallenge.nativeInstanceIdHash).toMatch(/^v\d+:[A-Za-z0-9_-]{43}$/u);
    expect(hashes.verify(instanceId, storedChallenge.nativeInstanceIdHash!, 'native-instance')).toBe(true);
    expect(storedChallenge.nativeInstanceIdHash).not.toContain(instanceId);

    const code = sms.requests.findLast(request => request.correlationId === issued.challengeId)?.parameters.Code;
    if (!code) throw new Error('Fake SMS provider did not capture the native OTP.');
    const wrongInstance = await otp.verifyOtp(
      { challengeId: issued.challengeId, code, client: 'CUSTOMER_NATIVE_ANDROID', instanceId: randomBytes(32).toString('base64url') },
      '192.0.2.31',
    );
    expect(wrongInstance.challenge.kind).toBe('invalid');

    const browserAttempt = await otp.verifyOtp({ challengeId: issued.challengeId, code }, '192.0.2.31');
    expect(browserAttempt.challenge.kind).toBe('invalid');

    const verified = await otp.verifyOtp(
      { challengeId: issued.challengeId, code, client: 'CUSTOMER_NATIVE_ANDROID', instanceId },
      '192.0.2.31',
    );
    expect(verified.challenge.kind).toBe('success');
    if (verified.challenge.kind !== 'success') return;
    createdUserIds.push(verified.challenge.userId);
    const session = await sessions.createSession({
      userId: verified.challenge.userId,
      authenticationLevel: 'CUSTOMER_OTP',
      authenticatedAt: new Date(Date.now() - 1_000),
      nativeInstanceId: verified.challenge.nativeInstanceId,
    });
    const stored = await prisma.session.findUniqueOrThrow({ where: { id: session.sessionId } });
    expect(hashes.verify(instanceId, stored.nativeInstanceIdHash!, 'native-instance')).toBe(true);
    expect(stored.authenticationLevel).toBe('CUSTOMER_OTP');

    const principal = await principals.resolveBearerToken(`Bearer ${session.accessToken}`);
    expect(principal.authenticationLevel).toBe('CUSTOMER_OTP');
    expect([...principal.permissions]).toEqual([]);
  });

  it('rotates one-time refresh tokens and revokes the family on reuse', async () => {
    const instanceId = randomBytes(32).toString('base64url');
    const { session } = await issueNativeSession('000002', instanceId);

    const rotated = await sessions.rotateSession(session.refreshToken, 'CUSTOMER_OTP', undefined, instanceId);
    expect(rotated.tokenFamilyId).toBe(session.tokenFamilyId);
    expect(rotated.refreshToken).not.toBe(session.refreshToken);

    await expect(
      sessions.rotateSession(session.refreshToken, 'CUSTOMER_OTP', undefined, instanceId),
    ).rejects.toMatchObject({ authCode: 'AUTH_SESSION_REPLAYED' });

    await expect(
      sessions.rotateSession(rotated.refreshToken, 'CUSTOMER_OTP', undefined, instanceId),
    ).rejects.toBeInstanceOf(AuthSessionException);
    const live = await prisma.session.count({ where: { tokenFamilyId: session.tokenFamilyId, revokedAt: null } });
    expect(live).toBe(0);
  });

  it('rejects an instance mismatch without revoking the bound family', async () => {
    const instanceId = randomBytes(32).toString('base64url');
    const { session } = await issueNativeSession('000003', instanceId);
    await expect(
      sessions.rotateSession(
        session.refreshToken,
        'CUSTOMER_OTP',
        undefined,
        randomBytes(32).toString('base64url'),
      ),
    ).rejects.toMatchObject({ authCode: 'AUTH_SESSION_INVALID' });

    const stillLive = await prisma.session.count({ where: { id: session.sessionId, revokedAt: null } });
    expect(stillLive).toBe(1);
    await expect(
      sessions.rotateSession(session.refreshToken, 'CUSTOMER_OTP', undefined, instanceId),
    ).resolves.toMatchObject({ tokenFamilyId: session.tokenFamilyId });
  });

  it('revokes a native family idempotently and never accepts a browser refresh for it', async () => {
    const instanceId = randomBytes(32).toString('base64url');
    const { session } = await issueNativeSession('000004', instanceId);

    expect(await sessions.revokeByRefreshToken(session.refreshToken)).toBe(false);
    expect(await sessions.revokeByRefreshToken(session.refreshToken, instanceId)).toBe(true);
    expect(await sessions.revokeByRefreshToken(session.refreshToken, instanceId)).toBe(false);
    await expect(
      sessions.rotateSession(session.refreshToken, 'CUSTOMER_OTP', undefined, instanceId),
    ).rejects.toBeInstanceOf(AuthSessionException);
  });

  it('keeps browser OTP sessions on cookie transport and logout-all revokes native families', async () => {
    const destination = mobile('000005');
    const issued = await otp.requestOtp({ mobile: destination, client: 'CUSTOMER_WEB' }, '192.0.2.32');
    createdChallengeIds.push(issued.challengeId);
    const code = sms.requests.findLast(request => request.correlationId === issued.challengeId)?.parameters.Code;
    if (!code) throw new Error('Fake SMS provider did not capture the browser OTP.');
    const verified = await otp.verifyOtp({ challengeId: issued.challengeId, code }, '192.0.2.32');
    expect(verified.challenge.kind).toBe('success');
    if (verified.challenge.kind !== 'success') return;
    createdUserIds.push(verified.challenge.userId);
    const browser = await sessions.createSession({
      userId: verified.challenge.userId,
      authenticationLevel: 'CUSTOMER_OTP',
      authenticatedAt: new Date(Date.now() - 1_000),
    });
    const browserRow = await prisma.session.findUniqueOrThrow({ where: { id: browser.sessionId } });
    expect(browserRow.nativeInstanceIdHash).toBeNull();
    await expect(
      sessions.rotateSession(
        browser.refreshToken,
        'CUSTOMER_OTP',
        undefined,
        randomBytes(32).toString('base64url'),
      ),
    ).rejects.toBeInstanceOf(AuthSessionException);
    await expect(
      sessions.rotateSession(browser.refreshToken, 'CUSTOMER_OTP'),
    ).resolves.toMatchObject({ tokenFamilyId: browser.tokenFamilyId });
    expect(await sessions.revokeByRefreshToken(browser.refreshToken)).toBe(true);

    const instanceId = randomBytes(32).toString('base64url');
    const native = await issueNativeSession('000006', instanceId);
    expect(await sessions.revokeAllSessions(native.userId)).toBeGreaterThan(0);
    await expect(
      principals.resolveBearerToken(`Bearer ${native.session.accessToken}`),
    ).rejects.toBeInstanceOf(AuthSessionException);
  });
});
