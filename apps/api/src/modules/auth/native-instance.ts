import { BadRequestException } from '@nestjs/common';
import type { CustomerOtpClient } from '@iranyaragh/contracts';

export const NATIVE_INSTANCE_ID_BYTES = 32;
export const NATIVE_INSTANCE_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export type CustomerOtpInstance =
  | Readonly<{ native: false; instanceId?: undefined }>
  | Readonly<{ native: true; instanceId: string }>;

function validationError(message: string): BadRequestException {
  return new BadRequestException({ code: 'VALIDATION_ERROR', message });
}

export function requireNativeInstanceId(value: unknown): string {
  if (typeof value !== 'string' || !NATIVE_INSTANCE_ID_PATTERN.test(value)) {
    throw validationError('instanceId must be 43 base64url characters encoding 32 random bytes.');
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.length !== NATIVE_INSTANCE_ID_BYTES || decoded.toString('base64url') !== value) {
    throw validationError('instanceId must be a canonical base64url encoding of 32 random bytes.');
  }
  return value;
}

export function resolveCustomerOtpInstance(
  client: CustomerOtpClient | undefined,
  instanceId: string | undefined,
): CustomerOtpInstance {
  if (client === 'CUSTOMER_NATIVE_ANDROID') {
    return Object.freeze({ native: true, instanceId: requireNativeInstanceId(instanceId) });
  }
  if (client !== undefined && client !== 'CUSTOMER_WEB') {
    throw validationError('client must be CUSTOMER_WEB or CUSTOMER_NATIVE_ANDROID.');
  }
  if (instanceId !== undefined) {
    throw validationError('instanceId is only accepted for CUSTOMER_NATIVE_ANDROID.');
  }
  return Object.freeze({ native: false });
}
