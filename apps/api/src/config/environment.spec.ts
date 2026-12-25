import { describe, expect, it } from 'vitest';
import { parseCorsOrigins, parseTrustProxy, validateEnvironment } from './environment';

describe('media scanner configuration', () => {
  it('uses bounded private daemon settings', () => {
    expect(validateEnvironment({ ...validDevelopmentEnvironment, PRODUCT_MEDIA_SCANNER_HOST: 'malware-scanner' })).toMatchObject({
      PRODUCT_MEDIA_SCANNER_HOST: 'malware-scanner', PRODUCT_MEDIA_SCANNER_PORT: 3310, PRODUCT_MEDIA_SCANNER_TIMEOUT_MS: 15000,
    });
    for (const input of [
      { PRODUCT_MEDIA_SCANNER_HOST: 'http://scanner:3310' },
      { PRODUCT_MEDIA_SCANNER_PORT: 0 },
      { PRODUCT_MEDIA_SCANNER_TIMEOUT_MS: 30001 },
    ]) expect(() => validateEnvironment({ ...validDevelopmentEnvironment, ...input })).toThrow(/PRODUCT_MEDIA_SCANNER_/u);
  });
});

const validDevelopmentEnvironment = {
  NODE_ENV: 'development',
  API_PORT: '4000',
  DATABASE_URL: 'postgresql://app:app@localhost:5432/iraniyaragh',
  REDIS_URL: 'redis://localhost:6379',
  CORS_ORIGINS: 'http://localhost:5173,http://localhost:3001',
  AUTH_JWT_ISSUER: 'iranyaragh-api-test',
  JWT_ACCESS_SECRET: 'development-access-secret-0123456789',
  AUTH_HASH_KEY_VERSION: '7',
  AUTH_HASH_SECRET: 'development-hash-root-secret-0123456789',
  AUTH_TOTP_ENCRYPTION_KEY: 'development-totp-encryption-key-0123456789',
  OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
  OBJECT_STORAGE_ACCESS_KEY: 'minio',
  OBJECT_STORAGE_SECRET_KEY: 'development-object-secret',
  OBJECT_STORAGE_BUCKET: 'products',
  PUBLIC_MEDIA_ORIGIN: 'https://media.example.com',
};

const validProductionEnvironment = {
  ...validDevelopmentEnvironment,
  NODE_ENV: 'production',
  CORS_ORIGINS: 'https://admin.example.com,https://shop.example.com',
  STOREFRONT_ORIGIN: 'https://shop.example.com',
  PUBLIC_WEB_ORIGIN: 'https://shop.example.com',
  JWT_ACCESS_SECRET: 'access-secret-with-at-least-32-characters',
  AUTH_HASH_SECRET: 'hash-secret-with-at-least-32-characters',
  OBJECT_STORAGE_SECRET_KEY: 'object-secret-with-at-least-32-characters',
  SMS_IR_API_KEY: 'production-sms-ir-api-key',
  SMS_IR_OTP_TEMPLATE_ID: '123456',
  SMS_IR_ORDER_PAID_TEMPLATE_ID: '123457',
  SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: '123458',
  SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID: '123459',
  SMS_IR_TIMEOUT_MS: '5000',
  ZARINPAL_MERCHANT_ID: '11111111-2222-3333-4444-555555555555',
  ZARINPAL_CALLBACK_URL: 'https://pay.example.com/api/v1/payments/zarinpal/callback',
  ZARINPAL_TIMEOUT_MS: '5000',
  PRODUCT_MEDIA_IMAGE_MAX_BYTES: '20971520',
  PRODUCT_MEDIA_MAX_IMAGE_PIXELS: '40000000',
};

// A staging deployment that exists before a Zarinpal or SMS.ir account does.
// Both providers are explicitly switched off, so no gateway credential is
// present and none may be invented.
const validDisabledStagingEnvironment = {
  ...validProductionEnvironment,
  NODE_ENV: 'staging',
  CORS_ORIGINS: 'https://staging-admin.example.com,https://staging-shop.example.com',
  STOREFRONT_ORIGIN: 'https://staging-shop.example.com',
  PAYMENT_PROVIDER_MODE: 'disabled',
  SMS_PROVIDER_MODE: 'disabled',
  ZARINPAL_MERCHANT_ID: undefined,
  ZARINPAL_CALLBACK_URL: undefined,
  SMS_IR_API_KEY: undefined,
  SMS_IR_OTP_TEMPLATE_ID: undefined,
  SMS_IR_ORDER_PAID_TEMPLATE_ID: undefined,
  SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: undefined,
  SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID: undefined,
};

describe('optional transactional SMS activation', () => {
  it('leaves the existing production SMS configuration alone and both additional groups off by default', () => {
    const result = validateEnvironment(validProductionEnvironment);
    expect(result).toMatchObject({ SMS_IR_OTP_TEMPLATE_ID: 123456,
      SMS_IR_SHIPMENT_TRACKING_ENABLED: false, SMS_IR_ORDER_STATUS_ENABLED: false, SMS_IR_DELIVERY_REPORT_ENABLED: false });
    expect(result.SMS_IR_SHIPMENT_TRACKING_FROM).toBeUndefined();
    expect(result.SMS_IR_ORDER_STATUS_FROM).toBeUndefined();
  });
  it.each(['SMS_IR_SHIPMENT_TRACKING_FROM', 'SMS_IR_ORDER_STATUS_FROM', 'SMS_IR_DELIVERY_REPORT_FROM'])('requires explicit canonical UTC for %s', key => {
    const valid = '2026-12-25T00:00:00.000Z';
    expect(validateEnvironment({ ...validProductionEnvironment, [key]: valid })[key]).toBe(valid);
    for (const value of [undefined, null, ''])
      expect(validateEnvironment({ ...validProductionEnvironment, [key]: value })[key]).toBeUndefined();
    for (const value of [123, '2026-12-25', '2026-12-25T00:00:00+03:30', '2026-02-30T12:00:00.000Z', '2026-99-99T12:00:00.000Z', 'today'])
      expect(() => validateEnvironment({ ...validProductionEnvironment, [key]: value })).toThrow(key);
  });
});

describe('optional notification template IDs and switches', () => {
  it.each(['SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID', 'SMS_IR_ORDER_CANCELLED_TEMPLATE_ID', 'SMS_IR_ORDER_EXPIRED_TEMPLATE_ID', 'SMS_IR_ORDER_READY_TEMPLATE_ID'])('validates %s without making it mandatory', key => {
    expect(validateEnvironment({ ...validProductionEnvironment, [key]: '9999999999' })[key]).toBe(9999999999);
    expect(validateEnvironment({ ...validProductionEnvironment, [key]: '' })[key]).toBeUndefined();
    expect(() => validateEnvironment({ ...validProductionEnvironment, [key]: '10000000000' })).toThrow(key);
  });
  it.each(['SMS_IR_SHIPMENT_TRACKING_ENABLED','SMS_IR_ORDER_STATUS_ENABLED','SMS_IR_DELIVERY_REPORT_ENABLED'])('requires an explicit boolean for %s', key => {
    expect(validateEnvironment({ ...validProductionEnvironment, [key]: 'true' })[key]).toBe(true);
    expect(() => validateEnvironment({ ...validProductionEnvironment, [key]: 'yes' })).toThrow(key);
  });
});
describe('order expiry activation', () => {
  it('defaults off and requires an explicit boolean', () => {
    expect(validateEnvironment(validDevelopmentEnvironment).ORDER_EXPIRY_ENABLED).toBe(false);
    expect(validateEnvironment({ ...validDevelopmentEnvironment, ORDER_EXPIRY_ENABLED: 'true' }).ORDER_EXPIRY_ENABLED).toBe(true);
    expect(() => validateEnvironment({ ...validDevelopmentEnvironment, ORDER_EXPIRY_ENABLED: 'yes' })).toThrow(/ORDER_EXPIRY_ENABLED/);
  });
});

describe('parseCorsOrigins', () => {
  it('uses only known local origins by default in development', () => {
    expect(parseCorsOrigins(undefined, 'development')).toEqual(['http://localhost:5173', 'http://localhost:3001']);
  });

  it('normalizes whitespace and removes duplicate origins', () => {
    expect(parseCorsOrigins('https://admin.example.com, https://admin.example.com', 'production')).toEqual([
      'https://admin.example.com',
    ]);
  });

  it.each(['*', 'example.com', 'https://example.com/path', 'file:///tmp/admin'])(
    'rejects unsafe or invalid origin %s',
    (value) => {
      expect(() => parseCorsOrigins(value, 'production')).toThrow();
    },
  );

  it('requires an explicit allowlist in production', () => {
    expect(() => parseCorsOrigins(undefined, 'production')).toThrow('CORS_ORIGINS is required');
  });
});

describe('parseTrustProxy', () => {
  it('disables proxy trust when unset or empty', () => {
    expect(parseTrustProxy(undefined)).toEqual({ kind: 'disabled' });
    expect(parseTrustProxy('')).toEqual({ kind: 'disabled' });
    expect(parseTrustProxy('   ')).toEqual({ kind: 'disabled' });
  });

  it('parses an inline hop count', () => {
    expect(parseTrustProxy('1')).toEqual({ kind: 'hops', count: 1 });
    expect(parseTrustProxy('5')).toEqual({ kind: 'hops', count: 5 });
  });

  it.each(['0', '6', '10'])('rejects out-of-contract hop count %s', (value) => {
    expect(() => parseTrustProxy(value)).toThrow('hop count');
  });

  it('parses an explicit subnet allowlist', () => {
    expect(parseTrustProxy('127.0.0.1, 10.0.0.0/8')).toEqual({
      kind: 'subnets',
      subnets: ['127.0.0.1', '10.0.0.0/8'],
    });
  });

  it('parses IPv6 subnets', () => {
    expect(parseTrustProxy('2001:db8::/32')).toEqual({ kind: 'subnets', subnets: ['2001:db8::/32'] });
  });

  it.each([
    'example.com',
    '192.168.1.abc',
    '192.168.1.0/0',
    '10.0.0.0/33',
    '2001:db8::/0',
    '2001:db8::/129',
    '192.168.1.1/',
  ])('rejects unsafe proxy trust value %s', (value) => {
    expect(() => parseTrustProxy(value)).toThrow('TRUST_PROXY');
  });

  it('exposes the parsed value through validateEnvironment', () => {
    const result = validateEnvironment({ ...validDevelopmentEnvironment, TRUST_PROXY: '2' });
    expect(result.TRUST_PROXY).toEqual({ kind: 'hops', count: 2 });
  });

  it('leaves proxy trust disabled when omitted', () => {
    const result = validateEnvironment(validDevelopmentEnvironment);
    expect(result.TRUST_PROXY).toEqual({ kind: 'disabled' });
  });
});

describe('validateEnvironment', () => {
  it('requires a secure, path-free storefront origin in production', () => {
    expect(() => validateEnvironment({ ...validProductionEnvironment, STOREFRONT_ORIGIN: undefined }))
      .toThrow('STOREFRONT_ORIGIN is required');
    for (const origin of ['http://shop.example.com', 'https://shop.example.com/checkout', 'https://user@shop.example.com']) {
      expect(() => validateEnvironment({ ...validProductionEnvironment, STOREFRONT_ORIGIN: origin })).toThrow();
    }
    expect(validateEnvironment(validProductionEnvironment).STOREFRONT_ORIGIN).toBe('https://shop.example.com');
  });

  it('parses and returns typed development configuration', () => {
    const result = validateEnvironment(validDevelopmentEnvironment);
    expect(result.API_PORT).toBe(4000);
    expect(result.NODE_ENV).toBe('development');
    expect(result.CORS_ORIGINS).toBe('http://localhost:5173,http://localhost:3001');
  });

  it('exposes no development sign-in configuration at all', () => {
    const result = validateEnvironment(validDevelopmentEnvironment);
    expect(result).not.toHaveProperty('AUTH_DEV_CODE');
  });

  it.each([
    ['API_PORT', '70000'],
    ['DATABASE_URL', 'mysql://localhost/db'],
    ['REDIS_URL', 'http://localhost:6379'],
    ['OBJECT_STORAGE_ENDPOINT', 'localhost:9000'],
  ])('rejects invalid %s', (key, value) => {
    expect(() => validateEnvironment({ ...validDevelopmentEnvironment, [key]: value })).toThrow();
  });

  it('rejects short Auth secrets in every environment', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow('JWT_ACCESS_SECRET');
  });

  it('rejects surrounding whitespace instead of silently changing Auth key material', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        AUTH_HASH_SECRET: ` ${validDevelopmentEnvironment.AUTH_HASH_SECRET}`,
      }),
    ).toThrow('surrounding whitespace');
  });

  it('rejects identical access and hashing secrets', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        JWT_ACCESS_SECRET: 'development-access-secret-0123456789',
        AUTH_HASH_SECRET: 'development-access-secret-0123456789',
      }),
    ).toThrow('must be different');
  });

  it('rejects placeholder or short production secrets', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://admin.example.com',
        JWT_ACCESS_SECRET: 'change-me-access',
        AUTH_HASH_SECRET: 'hash-secret-with-at-least-32-characters',
      }),
    ).toThrow('JWT_ACCESS_SECRET');
  });

  it('requires an explicit API port in staging and production', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        NODE_ENV: 'production',
        API_PORT: undefined,
        CORS_ORIGINS: 'https://admin.example.com',
        JWT_ACCESS_SECRET: 'access-secret-with-at-least-32-characters',
        AUTH_HASH_SECRET: 'hash-secret-with-at-least-32-characters',
        OBJECT_STORAGE_SECRET_KEY: 'object-secret-with-at-least-32-characters',
        SMS_IR_API_KEY: validProductionEnvironment.SMS_IR_API_KEY,
        SMS_IR_OTP_TEMPLATE_ID: validProductionEnvironment.SMS_IR_OTP_TEMPLATE_ID,
        SMS_IR_ORDER_PAID_TEMPLATE_ID: validProductionEnvironment.SMS_IR_ORDER_PAID_TEMPLATE_ID,
        SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: validProductionEnvironment.SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID,
        SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID: validProductionEnvironment.SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID,
        ZARINPAL_MERCHANT_ID: validProductionEnvironment.ZARINPAL_MERCHANT_ID,
        ZARINPAL_CALLBACK_URL: validProductionEnvironment.ZARINPAL_CALLBACK_URL,
        PRODUCT_MEDIA_IMAGE_MAX_BYTES: validProductionEnvironment.PRODUCT_MEDIA_IMAGE_MAX_BYTES,
        PRODUCT_MEDIA_MAX_IMAGE_PIXELS: validProductionEnvironment.PRODUCT_MEDIA_MAX_IMAGE_PIXELS,
      }),
    ).toThrow('API_PORT is required');
  });

  it('requires an explicit Auth hash key version in staging and production', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://admin.example.com',
        AUTH_HASH_KEY_VERSION: undefined,
        JWT_ACCESS_SECRET: 'access-secret-with-at-least-32-characters',
        AUTH_HASH_SECRET: 'hash-secret-with-at-least-32-characters',
        OBJECT_STORAGE_SECRET_KEY: 'object-secret-with-at-least-32-characters',
        ZARINPAL_MERCHANT_ID: validProductionEnvironment.ZARINPAL_MERCHANT_ID,
        ZARINPAL_CALLBACK_URL: validProductionEnvironment.ZARINPAL_CALLBACK_URL,
      }),
    ).toThrow('AUTH_HASH_KEY_VERSION');
  });

  it('rejects placeholder or short staging secrets', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        NODE_ENV: 'staging',
        CORS_ORIGINS: 'https://staging-admin.example.com',
        JWT_ACCESS_SECRET: 'change-me-access',
        AUTH_HASH_SECRET: 'hash-secret-with-at-least-32-characters',
        ZARINPAL_MERCHANT_ID: validProductionEnvironment.ZARINPAL_MERCHANT_ID,
        ZARINPAL_CALLBACK_URL: validProductionEnvironment.ZARINPAL_CALLBACK_URL,
      }),
    ).toThrow('JWT_ACCESS_SECRET');
  });

  it('accepts explicit strong production configuration', () => {
    const result = validateEnvironment(validProductionEnvironment);
    expect(result.NODE_ENV).toBe('production');
    expect(result.SMS_IR_OTP_TEMPLATE_ID).toBe(123456);
    expect(result.SMS_IR_TIMEOUT_MS).toBe(5000);
  });

  it.each(['SMS_IR_API_KEY'])('requires %s outside local environments', (key) => {
    expect(() =>
      validateEnvironment({
        ...validProductionEnvironment,
        [key]: undefined,
      }),
    ).toThrow(key);
  });

  it.each([
    'SMS_IR_OTP_TEMPLATE_ID',
    'SMS_IR_ORDER_PAID_TEMPLATE_ID',
    'SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID',
    'SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID',
  ])('allows Admin-managed %s but rejects invalid environment overrides', (key) => {
    expect(validateEnvironment({ ...validProductionEnvironment, [key]: undefined })[key]).toBeUndefined();
    expect(() => validateEnvironment({ ...validProductionEnvironment, [key]: '0' })).toThrow(key);
  });

  it.each([
    ['SMS_IR_OTP_TEMPLATE_ID', '0'],
    ['SMS_IR_OTP_TEMPLATE_ID', '10000000000'],
    ['SMS_IR_TIMEOUT_MS', '499'],
    ['SMS_IR_TIMEOUT_MS', '10001'],
    ['SMS_IR_TIMEOUT_MS', '1.5'],
  ])('rejects out-of-contract %s=%s', (key, value) => {
    expect(() => validateEnvironment({ ...validProductionEnvironment, [key]: value })).toThrow(key);
  });

  it.each([' padded-key', 'padded-key ', 'key with space', 'key\nwith-control'])(
    'rejects SMS API key whitespace/control characters without normalization: %s',
    (apiKey) => {
      expect(() =>
        validateEnvironment({
          ...validProductionEnvironment,
          SMS_IR_API_KEY: apiKey,
        }),
      ).toThrow('SMS_IR_API_KEY');
    },
  );

  it('keeps SMS.ir optional in development where the deterministic fake is used', () => {
    const result = validateEnvironment(validDevelopmentEnvironment);
    expect(result.SMS_IR_API_KEY).toBeUndefined();
    expect(result.SMS_IR_OTP_TEMPLATE_ID).toBeUndefined();
  });

  it('accepts a distinct current and previous Auth hashing key pair', () => {
    const result = validateEnvironment({
      ...validDevelopmentEnvironment,
      JWT_ACCESS_SECRET: 'development-access-secret-0123456789',
      AUTH_HASH_SECRET: 'development-current-hash-secret-012345',
      AUTH_HASH_KEY_VERSION: '8',
      AUTH_HASH_PREVIOUS_SECRET: 'development-previous-hash-secret-01234',
      AUTH_HASH_PREVIOUS_KEY_VERSION: '7',
    });

    expect(result.AUTH_HASH_KEY_VERSION).toBe(8);
    expect(result.AUTH_HASH_PREVIOUS_KEY_VERSION).toBe(7);
  });

  it('rejects incomplete or duplicate Auth hashing rotation keys', () => {
    const strongBase = {
      ...validDevelopmentEnvironment,
      JWT_ACCESS_SECRET: 'development-access-secret-0123456789',
      AUTH_HASH_SECRET: 'development-current-hash-secret-012345',
    };

    expect(() =>
      validateEnvironment({
        ...strongBase,
        AUTH_HASH_PREVIOUS_KEY_VERSION: '6',
      }),
    ).toThrow('must be configured together');
    expect(() =>
      validateEnvironment({
        ...strongBase,
        AUTH_HASH_PREVIOUS_KEY_VERSION: '7',
        AUTH_HASH_PREVIOUS_SECRET: strongBase.AUTH_HASH_SECRET,
      }),
    ).toThrow('distinct versions and secrets');
  });

  it('uses local S3-compatible defaults and parses explicit path-style configuration', () => {
    const local = validateEnvironment(validDevelopmentEnvironment);
    expect(local.OBJECT_STORAGE_REGION).toBe('us-east-1');
    expect(local.OBJECT_STORAGE_FORCE_PATH_STYLE).toBe(true);
    expect(local.PRODUCT_MEDIA_MAX_ASSETS).toBe(12);
    expect(local.PRODUCT_MEDIA_MAX_VIDEOS).toBe(3);
    expect(local.PRODUCT_MEDIA_UPLOAD_TTL_SECONDS).toBe(900);
    expect(local.PUBLIC_MEDIA_ORIGIN).toBe('https://media.example.com');

    const production = validateEnvironment({
      ...validProductionEnvironment,
      OBJECT_STORAGE_REGION: 'eu-central-1',
      OBJECT_STORAGE_FORCE_PATH_STYLE: 'false',
    });
    expect(production.OBJECT_STORAGE_REGION).toBe('eu-central-1');
    expect(production.OBJECT_STORAGE_FORCE_PATH_STYLE).toBe(false);
  });

  it('requires a controlled HTTPS public media origin in production', () => {
    expect(() => validateEnvironment({ ...validProductionEnvironment, PUBLIC_MEDIA_ORIGIN: undefined })).toThrow('PUBLIC_MEDIA_ORIGIN');
    expect(() => validateEnvironment({ ...validProductionEnvironment, PUBLIC_MEDIA_ORIGIN: 'http://media.example.com' })).toThrow('PUBLIC_MEDIA_ORIGIN');
    expect(() => validateEnvironment({ ...validProductionEnvironment, PUBLIC_MEDIA_ORIGIN: 'https://user:secret@media.example.com' })).toThrow('PUBLIC_MEDIA_ORIGIN');
  });

  it('rejects ambiguous object-storage booleans', () => {
    expect(() =>
      validateEnvironment({
        ...validDevelopmentEnvironment,
        OBJECT_STORAGE_FORCE_PATH_STYLE: 'yes',
      }),
    ).toThrow('OBJECT_STORAGE_FORCE_PATH_STYLE');
  });

  it('requires an HTTPS origin without mutable signature components for browser uploads', () => {
    expect(validateEnvironment({ ...validProductionEnvironment, OBJECT_STORAGE_UPLOAD_ENDPOINT: 'https://store.example.com' }).OBJECT_STORAGE_UPLOAD_ENDPOINT).toBe('https://store.example.com');
    for (const endpoint of ['http://store.example.com', 'https://user:secret@store.example.com', 'https://store.example.com/media', 'https://store.example.com?signature=unsafe', 'https://store.example.com#unsafe']) {
      expect(() => validateEnvironment({ ...validProductionEnvironment, OBJECT_STORAGE_UPLOAD_ENDPOINT: endpoint })).toThrow('OBJECT_STORAGE_UPLOAD_ENDPOINT');
    }
  });

  it.each([
    ['PRODUCT_MEDIA_MAX_ASSETS', '101'],
    ['PRODUCT_MEDIA_MAX_VIDEOS', '21'],
    ['PRODUCT_MEDIA_IMAGE_MAX_BYTES', '101'],
    ['PRODUCT_MEDIA_UPLOAD_TTL_SECONDS', '1801'],
  ])('rejects unsafe media policy setting %s=%s', (key, value) => {
    expect(() => validateEnvironment({ ...validDevelopmentEnvironment, [key]: value })).toThrow(key);
  });
});

describe('disabled providers', () => {
  it('boots staging with payments and SMS disabled and no gateway credentials', () => {
    const result = validateEnvironment(validDisabledStagingEnvironment);
    expect(result.NODE_ENV).toBe('staging');
    expect(result.PAYMENT_PROVIDER_MODE).toBe('disabled');
    expect(result.SMS_PROVIDER_MODE).toBe('disabled');
  });

  it('still enforces the security-critical staging requirements while disabled', () => {
    // Disabling the payment and SMS gateways must not become a way to boot a
    // staging environment without TOTP key protection or media limits.
    expect(() =>
      validateEnvironment({ ...validDisabledStagingEnvironment, AUTH_TOTP_ENCRYPTION_KEY: 'too-short' }),
    ).toThrow('AUTH_TOTP_ENCRYPTION_KEY');
    expect(() =>
      validateEnvironment({ ...validDisabledStagingEnvironment, PRODUCT_MEDIA_IMAGE_MAX_BYTES: undefined }),
    ).toThrow('PRODUCT_MEDIA_IMAGE_MAX_BYTES');
    expect(() => validateEnvironment({ ...validDisabledStagingEnvironment, PUBLIC_MEDIA_ORIGIN: '' })).toThrow(
      'PUBLIC_MEDIA_ORIGIN',
    );
  });

  it('refuses disabled payments in production', () => {
    expect(() =>
      validateEnvironment({
        ...validProductionEnvironment,
        PAYMENT_PROVIDER_MODE: 'disabled',
        ZARINPAL_MERCHANT_ID: undefined,
      }),
    ).toThrow('PAYMENT_PROVIDER_MODE=disabled is not allowed in production.');
  });

  it('refuses disabled SMS in production', () => {
    expect(() =>
      validateEnvironment({
        ...validProductionEnvironment,
        SMS_PROVIDER_MODE: 'disabled',
        SMS_IR_API_KEY: undefined,
        SMS_IR_OTP_TEMPLATE_ID: undefined,
      }),
    ).toThrow('SMS_PROVIDER_MODE=disabled is not allowed in production.');
  });

  it('still requires real Zarinpal credentials in production', () => {
    // A production deploy cannot reach "no merchant id" by any route.
    expect(() => validateEnvironment({ ...validProductionEnvironment, ZARINPAL_MERCHANT_ID: undefined })).toThrow(
      'ZARINPAL_MERCHANT_ID',
    );
    expect(() => validateEnvironment({ ...validProductionEnvironment, ZARINPAL_CALLBACK_URL: '' })).toThrow(
      'ZARINPAL_CALLBACK_URL',
    );
  });

  it('still requires real SMS.ir credentials in production', () => {
    expect(() => validateEnvironment({ ...validProductionEnvironment, SMS_IR_API_KEY: undefined })).toThrow(
      'SMS_IR_API_KEY',
    );
  });

  it('never accepts the sandbox gateway in staging', () => {
    // The pre-existing invariant: only live or disabled, so a staging deploy can
    // never quietly settle against a test merchant.
    expect(() => validateEnvironment({ ...validDisabledStagingEnvironment, PAYMENT_PROVIDER_MODE: 'sandbox' })).toThrow(
      'PAYMENT_PROVIDER_MODE',
    );
  });

  it.each(['PAYMENT_PROVIDER_MODE', 'SMS_PROVIDER_MODE'])('rejects an unknown %s value', (key) => {
    expect(() => validateEnvironment({ ...validDisabledStagingEnvironment, [key]: 'mock' })).toThrow(key);
  });
});

describe('private SMS operator test opt-in', () => {
  it('defaults off and requires canonical private configuration when enabled', () => {
    expect(validateEnvironment(validProductionEnvironment)).toMatchObject({ SMS_IR_TEST_SEND_ENABLED: false });
    expect(validateEnvironment({ ...validProductionEnvironment, SMS_IR_TEST_SEND_ENABLED: 'true',
      SMS_IR_TEST_MOBILE: '+989121234567' })).toMatchObject({ SMS_IR_TEST_SEND_ENABLED: true });
    for (const fields of [
      { SMS_IR_TEST_SEND_ENABLED: 'true' }, { SMS_IR_TEST_MOBILE: '09121234567' },
      { SMS_IR_TEST_SEND_ENABLED: 'yes' },
    ]) expect(() => validateEnvironment({ ...validProductionEnvironment, ...fields })).toThrow(/SMS_IR_TEST_/u);
    expect(() => validateEnvironment({ ...validDisabledStagingEnvironment, SMS_IR_TEST_SEND_ENABLED: 'true',
      SMS_IR_TEST_MOBILE: '+989121234567' })).toThrow(/SMS_IR_TEST_/u);
  });
});

describe('invoice PDF worker asset directory', () => {
  it('accepts the absolute directory baked into the production worker image', () => {
    expect(validateEnvironment({ ...validProductionEnvironment, INVOICE_PDF_ASSETS_DIR: '/app/assets' })
      .INVOICE_PDF_ASSETS_DIR).toBe('/app/assets');
  });

  it.each(['app/assets', '/', '/app//assets', '/app/assets/', '/app/../assets', `/${'a'.repeat(300)}`])(
    'rejects an unbounded or noncanonical asset directory: %s', path => {
      expect(() => validateEnvironment({ ...validProductionEnvironment, INVOICE_PDF_ASSETS_DIR: path }))
        .toThrow(/INVOICE_PDF_ASSETS_DIR/u);
    },
  );
});
