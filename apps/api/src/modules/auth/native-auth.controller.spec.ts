import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthPrincipalContext, AuthPrincipalService } from './auth-principal.service';
import type { AuthSessionService } from './auth-session.service';
import { AuthSessionException } from './auth-session.service';
import { NativeAuthController } from './native-auth.controller';
import type { RateLimitService } from './rate-limit.service';

const instanceId = randomBytes(32).toString('base64url');
const refreshToken = randomBytes(32).toString('base64url');

const customerPrincipal: AuthPrincipalContext = Object.freeze({
  userId: 'user-native',
  sessionId: 'session-native-2',
  tokenId: 'jti-native',
  authenticationLevel: 'CUSTOMER_OTP',
  authenticatedAt: new Date(Date.now() - 30_000),
  accessExpiresAt: new Date(Date.now() + 600_000),
  permissions: new Set<string>(),
});

function createController(overrides: {
  rotate?: ReturnType<typeof vi.fn>;
  revoke?: ReturnType<typeof vi.fn>;
  principal?: AuthPrincipalContext;
  enforce?: ReturnType<typeof vi.fn>;
} = {}) {
  const rotate = overrides.rotate ?? vi.fn(async () => ({
    accessToken: 'at-native-2',
    csrfToken: 'never-exposed',
    expiresAt: new Date(Date.now() + 1_800_000),
    refreshToken: 'rt-native-2',
    sessionId: 'session-native-2',
    tokenFamilyId: 'tf-native',
  }));
  const revoke = overrides.revoke ?? vi.fn(async () => true);
  const enforce = overrides.enforce ?? vi.fn(async () => ({ allowed: true, limit: 30, remaining: 29, retryAfterSeconds: 0, windowSeconds: 60 }));
  const sessions = {
    rotateSession: rotate,
    revokeByRefreshToken: revoke,
  } as unknown as AuthSessionService;
  const principals = {
    resolveBearerToken: vi.fn(async () => overrides.principal ?? customerPrincipal),
  } as unknown as AuthPrincipalService;
  const limits = { enforce } as unknown as RateLimitService;
  return { controller: new NativeAuthController(sessions, principals, limits), rotate, revoke, enforce };
}

describe('NativeAuthController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rotates a native refresh token into body-only credentials', async () => {
    const { controller, rotate, enforce } = createController();

    const result = await controller.refresh({ refreshToken, instanceId }, { ip: '192.0.2.10' } as never);

    expect(enforce).toHaveBeenCalledWith(
      expect.objectContaining({ dimension: 'native-refresh:ip', value: '192.0.2.10', context: 'ip' }),
    );
    expect(rotate).toHaveBeenCalledWith(refreshToken, 'CUSTOMER_OTP', undefined, instanceId);
    expect(result.data).toMatchObject({
      accessToken: 'at-native-2',
      tokenType: 'Bearer',
      expiresInSeconds: 600,
      refreshToken: 'rt-native-2',
    });
    expect(result.data).not.toHaveProperty('csrfToken');
    expect(result.data.principal.permissions).toEqual([]);
    expect(result.data.refreshExpiresAt).toEqual(expect.any(String));
  });

  it('does not grant a staff permission snapshot to a native session', async () => {
    const staffLike = { ...customerPrincipal, authenticationLevel: 'STAFF_MFA', permissions: new Set(['catalog.write']) };
    const { controller } = createController({ principal: staffLike });

    await expect(controller.refresh({ refreshToken, instanceId }, { ip: '192.0.2.10' } as never)).rejects.toBeInstanceOf(
      AuthSessionException,
    );
  });

  it('logs out idempotently and scopes revocation to the bound instance', async () => {
    const revoke = vi.fn(async () => false);
    const { controller } = createController({ revoke });

    await expect(controller.logout({ refreshToken, instanceId })).resolves.toEqual({ data: {} });
    await expect(controller.logout({ refreshToken, instanceId })).resolves.toEqual({ data: {} });
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledWith(refreshToken, instanceId);
  });
});
