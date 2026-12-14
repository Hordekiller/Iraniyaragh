import { Body, Controller, Header, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBody, ApiResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import type { EmptyResponse, NativeSessionResponse } from '@iranyaragh/contracts';
import { AuthPrincipalService, type AuthPrincipalContext } from './auth-principal.service';
import { AuthSessionException, AuthSessionService } from './auth-session.service';
import { OTP_REQUEST_IP_FALLBACK } from './customer-otp.service';
import { NativeLogoutDto, NativeRefreshDto } from './native-auth.dto';
import { RateLimitService } from './rate-limit.service';

const ACCESS_TOKEN_TYPE = 'Bearer';
const ACCESS_TOKEN_TTL_SECONDS = 600;
const CUSTOMER_LEVEL = 'CUSTOMER_OTP' as const;

const CREDENTIALS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['refreshToken', 'instanceId'],
  properties: {
    refreshToken: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
    instanceId: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$', description: 'Canonical base64url encoding of 32 client-generated random bytes; must match the app instance bound at OTP verification.' },
  },
};

@Controller({ path: 'auth/native', version: '1' })
export class NativeAuthController {
  constructor(
    private readonly sessions: AuthSessionService,
    private readonly principals: AuthPrincipalService,
    private readonly limits: RateLimitService,
  ) {}

  @Post('refresh')
  @ApiBody({ schema: CREDENTIALS_SCHEMA })
  @ApiResponse({ status: 200, description: 'Rotated bearer access token and opaque refresh token. Never sets cookies or returns CSRF material.',
    schema: { type: 'object', required: ['data'], properties: { data: { type: 'object',
      required: ['accessToken', 'tokenType', 'expiresInSeconds', 'refreshToken', 'refreshExpiresAt', 'principal'],
      properties: {
        accessToken: { type: 'string' }, tokenType: { type: 'string', enum: ['Bearer'] },
        expiresInSeconds: { type: 'integer', enum: [600] }, refreshToken: { type: 'string' },
        refreshExpiresAt: { type: 'string', format: 'date-time' }, principal: { type: 'object' },
      } } } } })
  @ApiResponse({ status: 401, description: 'AUTH_SESSION_INVALID or AUTH_SESSION_REPLAYED; clients must clear local credentials.' })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED with Retry-After.' })
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  async refresh(
    @Body() body: NativeRefreshDto,
    @Req() request: Request,
  ): Promise<NativeSessionResponse> {
    await this.limits.enforce({
      dimension: 'native-refresh:ip',
      value: typeof request.ip === 'string' && request.ip.trim() !== '' ? request.ip : OTP_REQUEST_IP_FALLBACK,
      context: 'ip',
    });

    const issued = await this.sessions.rotateSession(
      body.refreshToken,
      CUSTOMER_LEVEL,
      undefined,
      body.instanceId,
    );
    const principal = await this.principals.resolveBearerToken(`${ACCESS_TOKEN_TYPE} ${issued.accessToken}`);
    this.assertCustomerOnly(principal);

    return {
      data: {
        accessToken: issued.accessToken,
        tokenType: ACCESS_TOKEN_TYPE,
        expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
        refreshToken: issued.refreshToken,
        refreshExpiresAt: issued.expiresAt.toISOString(),
        principal: this.toAuthPrincipal(principal),
      },
    };
  }

  @Post('logout')
  @ApiBody({ schema: CREDENTIALS_SCHEMA })
  @ApiResponse({ status: 200, description: 'Idempotent revocation of the bound session family. Never sets cookies.' })
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  async logout(@Body() body: NativeLogoutDto): Promise<EmptyResponse> {
    await this.sessions.revokeByRefreshToken(body.refreshToken, body.instanceId);
    return { data: {} };
  }

  private assertCustomerOnly(principal: AuthPrincipalContext): void {
    if (principal.authenticationLevel !== CUSTOMER_LEVEL || principal.permissions.size !== 0) {
      throw new AuthSessionException('AUTH_SESSION_INVALID');
    }
  }

  private toAuthPrincipal(principal: AuthPrincipalContext) {
    return {
      userId: principal.userId,
      sessionId: principal.sessionId,
      authenticationLevel: principal.authenticationLevel,
      permissions: [...principal.permissions],
      authenticatedAt: principal.authenticatedAt.toISOString(),
      accessExpiresAt: principal.accessExpiresAt.toISOString(),
    };
  }
}
