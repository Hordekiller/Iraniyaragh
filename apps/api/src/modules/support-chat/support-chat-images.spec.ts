import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupportChatImageStaffController, SupportChatImageCustomerController } from './support-chat-image.controller';
import type { SupportChatImageService } from './support-chat-images';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';

afterEach(() => vi.unstubAllEnvs());
import {
  IMAGE_INPUT_MAX, IMAGE_OUTPUT_MAX, imageData, normalizeSupportImage, parseSupportImage,
  requireImageReference, supportImagesEnabled,
} from './support-chat-images';

describe('private support image boundary', () => {
  const key = randomUUID();
  const input = { clientKey: key, mime: 'image/jpeg', imageBase64: 'YWJj' };
  const scanner = () => ({ scan: vi.fn().mockResolvedValue('CLEAN') });
  const small = () => sharp({ create: { width: 120, height: 80, channels: 3, background: '#d4d4d4' } });
  it('requires a canonical bounded base64 payload and a server-owned namespace', () => {
    expect(parseSupportImage(input)).toEqual({ clientKey: 'image:' + key, mime: 'image/jpeg', bytes: Buffer.from('abc') });
    for (const body of [null, [], { ...input, ownerId: 'other' }, { ...input, clientKey: '../secret' },
      { ...input, mime: 'image/svg+xml' }, { ...input, imageBase64: 'data:image/jpeg;base64,YWJj' },
      { ...input, imageBase64: 'YQ==' + ' ' }, { ...input, imageBase64: 'YR==' }, { ...input, imageBase64: '' },
      { ...input, imageBase64: Buffer.alloc(IMAGE_INPUT_MAX + 1).toString('base64') }]) {
      expect(() => parseSupportImage(body)).toThrow();
    }
    expect(() => requireImageReference('not-an-image-id')).toThrow();
    expect(() => requireImageReference(key)).not.toThrow();
  });

  it('is off by default and requires all live gates and a production scanner', () => {
    const enabled = {
      SUPPORT_CHAT_IMAGE_ENABLED: 'true', SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_LAUNCHER_COMMISSIONED: 'true', SUPPORT_CHAT_CONTACT_REQUIRED: 'true',
      SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true', SUPPORT_CHAT_BALE_PANEL_ENABLED: 'true',
      SUPPORT_CHAT_BALE_OPERATOR_COORDINATION: 'true',
    };
    expect(supportImagesEnabled({})).toBe(false);
    expect(supportImagesEnabled({ ...enabled, NODE_ENV: 'production' })).toBe(false);
    expect(supportImagesEnabled({ ...enabled, NODE_ENV: 'production', PRODUCT_MEDIA_SCANNER_HOST: 'private-scanner' })).toBe(true);
    expect(supportImagesEnabled({ ...enabled, NODE_ENV: 'test', SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED: 'true' })).toBe(false);
    for (const gate of Object.keys(enabled)) expect(supportImagesEnabled({ ...enabled, NODE_ENV: 'test', [gate]: 'false' })).toBe(false);
  });

  it('re-encodes JPEG/PNG/WebP only, never preserving EXIF or alpha or original bytes', async () => {
    const source = await small().jpeg().withExif({ IFD0: { Artist: 'synthetic fixture' } }).toBuffer();
    expect((await sharp(source).metadata()).exif).toBeTruthy();
    for (const [bytes, mime] of [[source, 'image/jpeg'], [await small().png().toBuffer(), 'image/png'],
      [await small().webp().toBuffer(), 'image/webp']] as const) {
      const s = scanner();
      const result = await normalizeSupportImage(bytes, mime, s);
      expect(s.scan).toHaveBeenCalledWith(bytes);
      const meta = await sharp(result.bytes).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.exif).toBeUndefined();
      expect(meta.hasAlpha).toBe(false);
      expect(result.width).toBe(120);
      expect(result.height).toBe(80);
      expect(result.bytes.length).toBeLessThanOrEqual(IMAGE_OUTPUT_MAX);
      expect(imageData(result)).toEqual({ mime: 'image/jpeg', imageBase64: result.bytes.toString('base64') });
    }
  });

  it('fails closed for a mismatch, an invalid signature, scanner errors, and invalid dimensions', async () => {
    const bytes = await small().png().toBuffer();
    const s = scanner();
    await expect(normalizeSupportImage(bytes, 'image/jpeg', s)).rejects.toMatchObject({ status: 400 });
    await expect(normalizeSupportImage(Buffer.from('not an image'), 'image/jpeg', s)).rejects.toMatchObject({ status: 400 });
    await expect(normalizeSupportImage(Buffer.alloc(IMAGE_INPUT_MAX + 1), 'image/png', s)).rejects.toMatchObject({ status: 400 });
    expect(s.scan).not.toHaveBeenCalled();
    s.scan.mockResolvedValueOnce('INFECTED').mockRejectedValueOnce(Error('private scanner details'));
    await expect(normalizeSupportImage(bytes, 'image/png', s)).rejects.toMatchObject({ status: 503 });
    await expect(normalizeSupportImage(bytes, 'image/png', s)).rejects.toMatchObject({ status: 503 });
    const wide = await sharp({ create: { width: 5001, height: 1, channels: 3, background: '#ffffff' } }).png().toBuffer();
    await expect(normalizeSupportImage(wide, 'image/png', s)).rejects.toMatchObject({ status: 400 });
    expect(() => imageData(undefined)).toThrow();
    expect(() => imageData({ bytes: Buffer.alloc(IMAGE_OUTPUT_MAX + 1) })).toThrow();
    expect(() => imageData({ bytes: Buffer.alloc(16) })).toThrow();
  });
});

it('routes only current authenticated identities and enforces the configured staff allowlist', async () => {
  const service = { append: vi.fn().mockResolvedValue({ hasImage: true }), ownerImage: vi.fn().mockResolvedValue({ mime: 'image/jpeg' }),
    staffImage: vi.fn().mockResolvedValue({ mime: 'image/jpeg' }) } as unknown as SupportChatImageService;
  const customer = new SupportChatImageCustomerController(service);
  const staff = new SupportChatImageStaffController(service);
  const principal = { userId: 'customer-safe' } as AuthPrincipalContext;
  const image = randomUUID();
  const thread = randomUUID();
  await customer.append(principal, {});
  await customer.read(principal, image);
  expect(service.append).toHaveBeenCalledWith(principal.userId, {});
  expect(service.ownerImage).toHaveBeenCalledWith(principal.userId, image);
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_STAFF_OPERATOR_USER_IDS', 'operator-one,operator-two');
  await expect(staff.read(principal, thread, image)).rejects.toMatchObject({ status: 404 });
  expect(service.staffImage).not.toHaveBeenCalled();
  await expect(staff.read({ userId: 'operator-one' } as AuthPrincipalContext, thread, image)).resolves.toEqual({ data: { mime: 'image/jpeg' } });
  expect(service.staffImage).toHaveBeenCalledWith('operator-one', thread, image);
});
