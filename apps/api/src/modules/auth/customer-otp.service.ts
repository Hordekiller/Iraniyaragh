import { randomInt } from 'node:crypto';
import { BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { LoginAttemptOutcome, LoginMethod, OtpChannel, OtpPurpose, Prisma, UserStatus } from '@prisma/client';
import type { CustomerOtpRequest, CustomerOtpVerifyRequest } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { PrismaService } from '../../database/prisma.service';
import { AuthHashService } from './auth-hash.service';
import { normalizeIranianMobile } from './mobile';
import { resolveCustomerOtpInstance, type CustomerOtpInstance } from './native-instance';
import { RateLimitException, RateLimitService } from './rate-limit.service';
import {
  CUSTOMER_OTP_SMS_CONFIG,
  SMS_PROVIDER,
  type CustomerOtpSmsConfig,
  type SmsProvider,
  type SmsSendResult,
} from '../notifications/sms-provider';

export const OTP_TTL_SECONDS = 300;
export const OTP_RESEND_AFTER_SECONDS = 60;
export const OTP_ATTEMPTS_LIMIT = 5;
export const OTP_REQUEST_IP_FALLBACK = '0.0.0.0';

const MAX_SERIALIZABLE_ATTEMPTS = 5;

export type OtpIssueResult = Readonly<{
  challengeId: string;
  expiresInSeconds: typeof OTP_TTL_SECONDS;
  resendAfterSeconds: typeof OTP_RESEND_AFTER_SECONDS;
  deliveryStatus: 'accepted' | 'unknown_result';
}>;

export type OtpChallengeResult =
  | { kind: 'invalid' }
  | { kind: 'expired' }
  | { kind: 'success'; userId: string; deviceName?: string; nativeInstanceId?: string };

export type OtpVerifyResult = Readonly<{
  challenge: OtpChallengeResult;
}>;

class OtpConsumeRaceError extends Error {
  constructor() {
    super('OTP consume compare-and-swap lost.');
    this.name = 'OtpConsumeRaceError';
  }
}

@Injectable()
export class CustomerOtpService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthHashService) private readonly hashes: AuthHashService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(SMS_PROVIDER) private readonly smsProvider: SmsProvider,
    @Inject(CUSTOMER_OTP_SMS_CONFIG)
    private readonly smsConfig: CustomerOtpSmsConfig,
  ) {}

  async requestOtp(body: CustomerOtpRequest, ip: string | undefined): Promise<OtpIssueResult> {
    const instance = resolveCustomerOtpInstance(body.client, body.instanceId);
    const normalized = normalizeIranianMobile(body.mobile);
    if (!normalized) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Mobile must be a supported Iranian mobile number.',
      });
    }
    const mobile = normalized.value;
    const safeIp = this.safeIp(ip);

    // AUTH_CONTRACT §9 — request windows are consumed before any persistence
    // read so absent and existing destinations exercise comparable work.
    await this.limits.enforce({
      dimension: 'otp-request:destination',
      value: mobile,
      context: 'identifier',
    });
    await this.limits.enforce({
      dimension: 'otp-request:destination-15m',
      value: mobile,
      context: 'identifier',
    });
    await this.limits.enforce({
      dimension: 'otp-request:destination-24h',
      value: mobile,
      context: 'identifier',
    });
    await this.limits.enforce({
      dimension: 'otp-request:ip-hour',
      value: safeIp,
      context: 'ip',
    });
    await this.limits.enforce({
      dimension: 'otp-request:ip-24h',
      value: safeIp,
      context: 'ip',
    });

    const issued = await this.issueActiveChallenge(mobile, safeIp, instance.instanceId);
    const delivery = await this.dispatchOnce(mobile, issued.challengeId, issued.code);
    if (delivery.status !== 'accepted' && delivery.status !== 'unknown_result') {
      await this.invalidateAfterKnownDeliveryFailure(issued.challengeId, delivery);
      if (delivery.status === 'rate_limited') throw new RateLimitException(OTP_RESEND_AFTER_SECONDS);
      if (delivery.status === 'disabled') {
        // No message was attempted, so the challenge is invalidated rather than
        // left live: a code that could never have been delivered must not remain
        // verifiable. The distinct code tells the storefront this is a
        // configuration state, not a transient carrier fault, so it can say so
        // instead of telling a customer to keep retrying.
        throw new ServiceUnavailableException({
          code: 'SMS_PROVIDER_DISABLED',
          message: 'SMS delivery is not enabled on this deployment.',
          statusCode: 503,
        });
      }
      throw new ServiceUnavailableException({
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'Authentication delivery is temporarily unavailable.',
        statusCode: 503,
      });
    }
    // A failed evidence write must not prompt a resend after an accepted or
    // ambiguous upstream dispatch.
    await this.recordDeliveryOutcome(issued.challengeId, delivery).catch(() => undefined);
    return Object.freeze({
      challengeId: issued.challengeId,
      expiresInSeconds: OTP_TTL_SECONDS,
      resendAfterSeconds: OTP_RESEND_AFTER_SECONDS,
      deliveryStatus: delivery.status,
    });
  }

  async verifyOtp(body: CustomerOtpVerifyRequest, ip: string | undefined): Promise<OtpVerifyResult> {
    const instance = resolveCustomerOtpInstance(body.client, body.instanceId);
    const safeIp = this.safeIp(ip);
    const challenge = await this.consumeChallenge(body.challengeId, body.code, body.deviceName, instance, safeIp);

    if (challenge.kind === 'success') {
      return { challenge };
    }

    // Failed verifications consume the per-IP failure window (AUTH_CONTRACT §9).
    // Exceeding it surfaces a real 429 RATE_LIMITED with Retry-After; it is
    // intentionally not folded into the challenge result.
    await this.limits.enforce({
      dimension: 'otp-verify:ip-fail-hour',
      value: safeIp,
      context: 'ip',
    });
    return { challenge };
  }

  async resetIpVerificationFailures(ip: string | undefined): Promise<void> {
    await this.limits.reset({
      dimension: 'otp-verify:ip-fail-hour',
      value: this.safeIp(ip),
      context: 'ip',
    });
  }

  private async issueActiveChallenge(
    mobile: string,
    safeIp: string,
    nativeInstanceId?: string,
  ): Promise<{ challengeId: string; code: string }> {
    const requestId = getRequestId();
    const nativeInstanceIdHash = nativeInstanceId ? this.hashes.hash(nativeInstanceId, 'native-instance') : null;
    const code = this.generateCode();
    const codeHash = this.hashes.hash(code, 'otp');
    const destinationHash = this.hashes.hash(mobile, 'identifier');
    const ipHash = this.hashes.hash(safeIp, 'ip');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + OTP_TTL_SECONDS * 1_000);

    return this.runSerializable(async tx => {
      const user = await this.resolvePrincipal(tx, mobile);
      if (!user) throw new OtpConsumeRaceError();

      await tx.otpCode.updateMany({
        where: {
          destinationHash,
          purpose: OtpPurpose.SIGN_IN,
          consumedAt: null,
          invalidatedAt: null,
        },
        data: { invalidatedAt: now },
      });

      const created = await tx.otpCode.create({
        data: {
          userId: user.id,
          destinationHash,
          codeHash,
          nativeInstanceIdHash,
          purpose: OtpPurpose.SIGN_IN,
          channel: OtpChannel.SMS,
          maxAttempts: OTP_ATTEMPTS_LIMIT,
          expiresAt,
          requestedIpHash: ipHash,
          requestId,
        },
        select: { id: true },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action: 'auth.otp.requested',
          entityType: 'User',
          entityId: user.id,
          requestId,
          metadata: {
            purpose: OtpPurpose.SIGN_IN,
            channel: OtpChannel.SMS,
            method: 'RESEND_INVALIDATES_PRIOR' as const,
          },
        },
      });

      return { challengeId: created.id, code };
    });
  }

  private async dispatchOnce(mobile: string, challengeId: string, code: string): Promise<SmsSendResult> {
    let templateId = this.smsConfig.templateId;
    if (this.smsConfig.resolveTemplateId) {
      try { templateId = await this.smsConfig.resolveTemplateId() ?? 0; }
      catch { return { status: 'unavailable' }; } // No request was dispatched.
      if (templateId === 0) return { status: 'unavailable' };
    }
    try {
      return await this.smsProvider.send({
        purpose: 'customer_login',
        destination: mobile,
        templateId,
        parameters: { [this.smsConfig.codeParameterName]: code },
        correlationId: challengeId,
      });
    } catch {
      // A thrown transport error may have occurred after upstream acceptance.
      // Preserve the challenge and never retry automatically.
      return { status: 'unknown_result' };
    }
  }

  private async invalidateAfterKnownDeliveryFailure(challengeId: string, delivery: SmsSendResult): Promise<void> {
    const requestId = getRequestId();
    const outcome = delivery.status === 'rejected' ? `rejected:${delivery.reason}` : delivery.status;
    await this.runSerializable(async tx => {
      await tx.otpCode.updateMany({
        where: { id: challengeId, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          action: 'auth.otp.delivery_failed',
          entityType: 'OtpCode',
          entityId: challengeId,
          requestId,
          metadata: { provider: 'sms', outcome },
        },
      });
    });
  }

  private async recordDeliveryOutcome(challengeId: string, delivery: SmsSendResult): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        action: 'auth.otp.delivery_recorded',
        entityType: 'OtpCode',
        entityId: challengeId,
        requestId: getRequestId(),
        metadata: {
          provider: 'sms',
          outcome: delivery.status,
          ...(delivery.status === 'accepted' ? { providerMessageId: delivery.providerMessageId } : {}),
        },
      },
    });
  }

  private async consumeChallenge(
    challengeId: string,
    code: string,
    deviceName: string | undefined,
    instance: CustomerOtpInstance,
    safeIp: string,
  ): Promise<OtpChallengeResult> {
    const requestId = getRequestId();
    const now = new Date();

    return this.runSerializable(async tx => {
      const challenge = await tx.otpCode.findUnique({
        where: { id: challengeId },
        include: {
          user: {
            select: { id: true, mobile: true, status: true, lockedUntil: true },
          },
        },
      });

      if (
        !challenge ||
        challenge.consumedAt !== null ||
        challenge.invalidatedAt !== null ||
        challenge.purpose !== OtpPurpose.SIGN_IN ||
        challenge.channel !== OtpChannel.SMS ||
        !challenge.user ||
        challenge.user.mobile === null
      ) {
        return { kind: 'invalid' } as const;
      }
      if (challenge.expiresAt <= now) {
        return { kind: 'expired' } as const;
      }
      const boundInstanceHash = challenge.nativeInstanceIdHash ?? null;
      const instanceMatches =
        boundInstanceHash === null
          ? !instance.native
          : instance.native && this.hashes.verify(instance.instanceId, boundInstanceHash, 'native-instance');
      if (!instanceMatches) {
        return { kind: 'invalid' } as const;
      }
      if (challenge.attempts >= challenge.maxAttempts) {
        await tx.otpCode.update({
          where: { id: challenge.id },
          data: { invalidatedAt: now },
        });
        return { kind: 'invalid' } as const;
      }

      const codeMatches = this.hashes.verify(code, challenge.codeHash, 'otp');
      if (!codeMatches) {
        const attemptsAfterFailure = challenge.attempts + 1;
        await tx.otpCode.update({
          where: { id: challenge.id },
          data:
            attemptsAfterFailure >= challenge.maxAttempts
              ? { attempts: { increment: 1 }, invalidatedAt: now }
              : { attempts: { increment: 1 } },
        });
        await tx.loginAttempt.create({
          data: {
            userId: challenge.user.id,
            identifierHash: challenge.destinationHash,
            ipHash: this.hashes.hash(safeIp, 'ip'),
            method: LoginMethod.OTP,
            outcome: LoginAttemptOutcome.INVALID_CODE,
            requestId,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: challenge.user.id,
            action: 'auth.otp.failed',
            entityType: 'OtpCode',
            entityId: challenge.id,
            requestId,
            metadata: { outcome: LoginAttemptOutcome.INVALID_CODE },
          },
        });
        return { kind: 'invalid' } as const;
      }

      const ineligibleOutcome = this.ineligibleOutcome(challenge.user.status, challenge.user.lockedUntil, now);
      if (ineligibleOutcome) {
        await tx.otpCode.update({
          where: { id: challenge.id },
          data: { invalidatedAt: now },
        });
        await tx.loginAttempt.create({
          data: {
            userId: challenge.user.id,
            identifierHash: challenge.destinationHash,
            ipHash: this.hashes.hash(safeIp, 'ip'),
            method: LoginMethod.OTP,
            outcome: ineligibleOutcome,
            requestId,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: challenge.user.id,
            action: 'auth.otp.failed',
            entityType: 'OtpCode',
            entityId: challenge.id,
            requestId,
            metadata: { outcome: ineligibleOutcome },
          },
        });
        return { kind: 'invalid' } as const;
      }

      const consumed = await tx.otpCode.updateMany({
        where: { id: challenge.id, consumedAt: null, invalidatedAt: null },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) throw new OtpConsumeRaceError();

      const userWasPending = challenge.user.status === UserStatus.PENDING;
      await tx.user.update({
        where: { id: challenge.user.id },
        data: userWasPending
          ? {
              status: UserStatus.ACTIVE,
              isMobileVerified: true,
              mobileVerifiedAt: now,
              lastLoginAt: now,
            }
          : { lastLoginAt: now },
      });

      await tx.loginAttempt.create({
        data: {
          userId: challenge.user.id,
          identifierHash: challenge.destinationHash,
          ipHash: this.hashes.hash(safeIp, 'ip'),
          method: LoginMethod.OTP,
          outcome: LoginAttemptOutcome.SUCCESS,
          requestId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: challenge.user.id,
          action: 'auth.otp.verified',
          entityType: 'User',
          entityId: challenge.user.id,
          requestId,
          metadata: { outcome: LoginAttemptOutcome.SUCCESS },
        },
      });

      return {
        kind: 'success',
        userId: challenge.user.id,
        deviceName,
        ...(instance.native ? { nativeInstanceId: instance.instanceId } : {}),
      } as const;
    });
  }

  private ineligibleOutcome(status: UserStatus, lockedUntil: Date | null, now: Date): LoginAttemptOutcome | undefined {
    if (lockedUntil !== null && lockedUntil > now) return LoginAttemptOutcome.ACCOUNT_LOCKED;
    if (status === UserStatus.SUSPENDED) return LoginAttemptOutcome.ACCOUNT_SUSPENDED;
    if (status === UserStatus.LOCKED) return LoginAttemptOutcome.ACCOUNT_LOCKED;
    if (status === UserStatus.DELETED) return LoginAttemptOutcome.ACCOUNT_DELETED;
    return undefined;
  }

  private async resolvePrincipal(tx: Prisma.TransactionClient, mobile: string) {
    const existing = await tx.user.findUnique({
      where: { mobile },
      select: { id: true },
    });
    if (existing) return existing;

    try {
      return await tx.user.create({
        data: { mobile, status: UserStatus.PENDING },
        select: { id: true },
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        return tx.user.findUnique({ where: { mobile }, select: { id: true } });
      }
      throw error;
    }
  }

  private generateCode(): string {
    return String(randomInt(0, 1_000_000)).padStart(6, '0');
  }

  private safeIp(ip: string | undefined): string {
    return typeof ip === 'string' && ip.trim() !== '' ? ip : OTP_REQUEST_IP_FALLBACK;
  }

  private isUniqueViolation(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
  }

  private async runSerializable<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; attempt <= MAX_SERIALIZABLE_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction(operation, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        if (attempt === MAX_SERIALIZABLE_ATTEMPTS || !this.isRetryableTransactionError(error)) throw error;
      }
    }
    throw new Error('Unreachable serializable transaction state.');
  }

  private isRetryableTransactionError(error: unknown): boolean {
    return (
      error instanceof OtpConsumeRaceError ||
      (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2034')
    );
  }
}
