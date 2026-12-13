import { randomBytes } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { requireNativeInstanceId, resolveCustomerOtpInstance } from './native-instance';

const instanceId = randomBytes(32).toString('base64url');

describe('native app instance identifier', () => {
  it('accepts a canonical base64url encoding of 32 random bytes', () => {
    expect(requireNativeInstanceId(instanceId)).toBe(instanceId);
    expect(resolveCustomerOtpInstance('CUSTOMER_NATIVE_ANDROID', instanceId)).toEqual({
      native: true,
      instanceId,
    });
  });

  it.each([
    undefined,
    '',
    'short',
    `${instanceId.slice(0, -1)}!`,
    `${instanceId.slice(0, 42)}B`,
    `${instanceId}padding`,
  ])('rejects malformed or non-canonical instance identifiers', value => {
    expect(() => requireNativeInstanceId(value)).toThrow(BadRequestException);
  });

  it('keeps browser clients on the browser transport shape', () => {
    expect(resolveCustomerOtpInstance('CUSTOMER_WEB', undefined)).toEqual({ native: false });
    expect(resolveCustomerOtpInstance(undefined, undefined)).toEqual({ native: false });
    expect(() => resolveCustomerOtpInstance('CUSTOMER_WEB', instanceId)).toThrow(BadRequestException);
    expect(() => resolveCustomerOtpInstance('ADMIN_WEB' as never, undefined)).toThrow(BadRequestException);
    expect(() => resolveCustomerOtpInstance('CUSTOMER_NATIVE_ANDROID', undefined)).toThrow(BadRequestException);
  });
});
