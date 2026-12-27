import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { RateLimitService } from '../auth/rate-limit.service';
import { PRODUCT_MEDIA_MALWARE_SCANNER, type ProductMediaMalwareScanner } from '../media/malware-scanner.port';
import { balePanelContactGeneration } from './bale-panel-contact';
import type { PanelConfig } from './bale-operator-init';
import { baleSupportContactCurrent } from './support-chat-bale-contact';
import { isSupportReference } from './support-chat-bale-text';

export const SUPPORT_CHAT_IMAGE_PANEL_READER = Symbol('SUPPORT_CHAT_IMAGE_PANEL_READER');
export type SupportImagePanelReader = () => Promise<PanelConfig | null>;
export const IMAGE_INPUT_MAX = 640 * 1024;
export const IMAGE_OUTPUT_MAX = 256 * 1024;
const IMAGE_PIXELS_MAX = 8_000_000;
const IMAGE_THREAD_MAX = 10;
const IMAGE_GLOBAL_MAX = 400; // 100 MiB maximum live payload, excluding database and backup overhead.
const IMAGE_CONTENT = 'تصویر قطعه یا یراق';
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function supportImagesEnabled(env = process.env) {
  return env.SUPPORT_CHAT_IMAGE_ENABLED === 'true' && env.SUPPORT_CHAT_ENABLED === 'true' &&
    env.SUPPORT_CHAT_LAUNCHER_COMMISSIONED === 'true' &&
    env.SUPPORT_CHAT_CONTACT_REQUIRED === 'true' && env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED === 'true' &&
    env.SUPPORT_CHAT_BALE_PANEL_ENABLED === 'true' && env.SUPPORT_CHAT_BALE_OPERATOR_COORDINATION === 'true' &&
    env.SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED !== 'true' &&
    (env.NODE_ENV === 'test' || Boolean(env.PRODUCT_MEDIA_SCANNER_HOST?.trim()));
}

export function requireSupportImages() {
  if (!supportImagesEnabled()) throw new NotFoundException();
}

export function parseSupportImage(body: unknown): { clientKey: string; bytes: Buffer; mime: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 3 ||
      !Object.hasOwn(body, 'clientKey') || !Object.hasOwn(body, 'mime') || !Object.hasOwn(body, 'imageBase64')) {
    throw new BadRequestException('Invalid image.');
  }
  const { clientKey, mime, imageBase64 } = body as Record<string, unknown>;
  if (typeof clientKey !== 'string' || !isSupportReference(clientKey) ||
      typeof mime !== 'string' || !imageTypes.has(mime) ||
      typeof imageBase64 !== 'string' || !imageBase64.length ||
      imageBase64.length > 4 * Math.ceil(IMAGE_INPUT_MAX / 3) ||
      imageBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(imageBase64)) {
    throw new BadRequestException('Invalid or oversized image.');
  }
  const bytes = Buffer.from(imageBase64, 'base64');
  if (!bytes.length || bytes.length > IMAGE_INPUT_MAX || bytes.toString('base64') !== imageBase64) {
    throw new BadRequestException('Invalid or oversized image.');
  }
  return { clientKey: 'image:' + clientKey, bytes, mime };
}

/** Never store original image bytes, metadata, filename, or supplied URLs. */
export async function normalizeSupportImage(bytes: Buffer, mime: string, scanner: ProductMediaMalwareScanner) {
  if (!bytes.length || bytes.length > IMAGE_INPUT_MAX || !imageTypes.has(mime)) throw new BadRequestException('Invalid image.');
  let detected: Awaited<ReturnType<typeof fileTypeFromBuffer>>;
  try { detected = await fileTypeFromBuffer(bytes); } catch { throw new BadRequestException('Invalid image.'); }
  if (!detected || detected.mime !== mime || !imageTypes.has(detected.mime)) throw new BadRequestException('Invalid image format.');
  if (await scanner.scan(bytes).catch(() => 'UNAVAILABLE') !== 'CLEAN') {
    throw new ServiceUnavailableException('Image safety could not be confirmed.');
  }
  try {
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: IMAGE_PIXELS_MAX });
    const metadata = await image.metadata();
    if (!metadata.width || !metadata.height || metadata.width > 5000 || metadata.height > 5000 ||
        metadata.width * metadata.height > IMAGE_PIXELS_MAX || (metadata.pages ?? 1) !== 1) {
      throw new Error('Dimensions or frame count exceed limits');
    }
    const result = await image.rotate().resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 76 }).timeout({ seconds: 5 })
      .toBuffer({ resolveWithObject: true });
    if (!result.data.length || result.data.length > IMAGE_OUTPUT_MAX || result.info.format !== 'jpeg') throw new Error('Image output exceeds limits');
    return { bytes: result.data, width: result.info.width, height: result.info.height };
  } catch { throw new BadRequestException('Image could not be safely processed.'); }
}

export type SupportImageMessage = { id: string; content: string; sender: 'CUSTOMER'; createdAt: Date; hasImage: true };
export type SupportImageData = { mime: 'image/jpeg'; imageBase64: string };
export function imageData(row?: { bytes: Uint8Array }): SupportImageData {
  if (!row || row.bytes.length < 4 || row.bytes.length > IMAGE_OUTPUT_MAX ||
      row.bytes[0] !== 0xff || row.bytes[1] !== 0xd8 || row.bytes[2] !== 0xff) throw new NotFoundException();
  return { mime: 'image/jpeg', imageBase64: Buffer.from(row.bytes).toString('base64') };
}
export function requireImageReference(value: string) {
  if (!isSupportReference(value)) throw new NotFoundException();
}

@Injectable()
export class SupportChatImageService {
  private processing = false;
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(PRODUCT_MEDIA_MALWARE_SCANNER) private readonly scanner: ProductMediaMalwareScanner,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(SUPPORT_CHAT_IMAGE_PANEL_READER) private readonly readPanel: SupportImagePanelReader,
  ) {}

  async append(userId: string, body: unknown): Promise<SupportImageMessage> {
    requireSupportImages();
    const { clientKey, bytes, mime } = parseSupportImage(body);
    await this.limits.enforce({ dimension: 'support-image:upload', context: 'identifier', value: userId });
    // Verify registration/config before any expensive decoding or scan.
    const panel = await this.readPanel().catch(() => null);
    if (!panel) throw new ServiceUnavailableException('Private image support is unavailable.');
    const [registered] = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT c."id" FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
      WHERE c."ownerId" = ${userId} AND ${baleSupportContactCurrent}`;
    if (!registered) throw new ConflictException('Start the verified support conversation first.');
    await this.limits.enforce({ dimension: 'support-image:global', context: 'identifier', value: 'support-image' });
    // No unbounded queue in the API process; retain text chat if decoding is busy.
    if (this.processing) throw new HttpException('Image processing is busy. Retry shortly.', 429);
    this.processing = true;
    try {
      const normalized = await normalizeSupportImage(bytes, mime, this.scanner);
      const currentPanel = await this.readPanel().catch(() => null);
      if (!currentPanel || currentPanel.revision !== panel.revision) throw new ConflictException('Private support configuration changed.');
      const uploadDigest = digest(bytes);
      return await this.prisma.$transaction(async tx => {
        requireSupportImages();
        const [thread] = await tx.$queryRaw<{ id: string; marker: string }[]>`
          SELECT c."id", ${balePanelContactGeneration({ notBefore: panel.notBefore, panelRevision: panel.revision })} AS marker
          FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
          WHERE c."id" = ${registered.id} AND c."ownerId" = ${userId} AND ${baleSupportContactCurrent}
          AND CURRENT_TIMESTAMP >= ${panel.notBefore}::timestamptz
          FOR UPDATE OF c FOR SHARE OF u`;
        if (!thread) throw new ConflictException('Confirm your verified support contact first.');
        const [existing] = await tx.$queryRaw<(SupportImageMessage & { uploadDigest: string; marker: string | null })[]>`
          SELECT m."id", m."content", m."sender", m."createdAt", TRUE AS "hasImage", i."uploadDigest", m."balePanelContactGeneration" AS marker
          FROM "SupportChatMessage" m JOIN "SupportChatImage" i ON i."messageId" = m."id"
          WHERE m."conversationId" = ${thread.id} AND m."clientKey" = ${clientKey} AND m."sender" = 'CUSTOMER'`;
        if (existing) {
          if (existing.uploadDigest !== uploadDigest || existing.marker !== thread.marker) throw new ConflictException('Image key already used.');
          return { id: existing.id, content: existing.content, sender: existing.sender, createdAt: existing.createdAt, hasImage: true };
        }
        // Serialize only the small capacity check and insert; no image processing or external call in transaction.
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(714203, 1)`;
        const [counts] = await tx.$queryRaw<{ total: bigint; own: bigint; recent: bigint }[]>`
          SELECT (SELECT count(*) FROM "SupportChatImage") AS total,
            (SELECT count(*) FROM "SupportChatImage" i JOIN "SupportChatMessage" m ON m."id" = i."messageId"
              WHERE m."conversationId" = ${thread.id}) AS own,
            (SELECT count(*) FROM "SupportChatMessage" WHERE "conversationId" = ${thread.id} AND "sender" = 'CUSTOMER'
              AND "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '1 minute') AS recent`;
        if (counts.total >= BigInt(IMAGE_GLOBAL_MAX) || counts.own >= BigInt(IMAGE_THREAD_MAX)) {
          throw new ConflictException('Private image capacity has been reached.');
        }
        if (counts.recent >= 8n) throw new HttpException('Wait before sending another message.', 429);
        const id = randomUUID();
        // No customer-supplied text or file reaches the external Bale message.
        // The private operator panel is the only image-capable Bale entry point.
        const [created] = await tx.$queryRaw<SupportImageMessage[]>`
          INSERT INTO "SupportChatMessage" ("id","conversationId","clientKey","content","sender","balePanelContactGeneration","createdAt")
          VALUES (${id}, ${thread.id}, ${clientKey}, ${IMAGE_CONTENT}, 'CUSTOMER', ${thread.marker}, clock_timestamp() AT TIME ZONE 'UTC')
          RETURNING "id","content","sender","createdAt", TRUE AS "hasImage"`;
        await tx.supportChatImage.create({ data: {
          messageId: id, bytes: normalized.bytes, uploadDigest, width: normalized.width, height: normalized.height,
        } });
        if (process.env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED === 'true') {
          await tx.$executeRaw`INSERT INTO "SupportChatNotice" ("id","sourceMessageId") VALUES (${randomUUID()}, ${id})`;
        }
        await this.audit.record({ action: 'support.image.append', entityType: 'SupportChatMessage', entityId: id, actorId: userId }, tx);
        return created;
      });
    } finally { this.processing = false; }
  }

  async ownerImage(userId: string, id: string) {
    requireSupportImages();
    requireImageReference(id);
    await this.limits.enforce({ dimension: 'support-image:read', context: 'identifier', value: userId });
    const [row] = await this.prisma.$queryRaw<{ bytes: Uint8Array }[]>`
      SELECT i."bytes" FROM "SupportChatImage" i JOIN "SupportChatMessage" m ON m."id" = i."messageId"
      JOIN "SupportConversation" c ON c."id" = m."conversationId" JOIN "User" u ON u."id" = c."ownerId"
      WHERE i."messageId" = ${id} AND m."sender" = 'CUSTOMER' AND c."ownerId" = ${userId} AND ${baleSupportContactCurrent}`;
    return imageData(row);
  }

  async staffImage(operatorId: string, threadId: string, id: string) {
    requireSupportImages();
    requireImageReference(threadId);
    requireImageReference(id);
    await this.limits.enforce({ dimension: 'support-image:read', context: 'identifier', value: operatorId });
    const [row] = await this.prisma.$queryRaw<{ bytes: Uint8Array }[]>`
      SELECT i."bytes" FROM "SupportChatImage" i JOIN "SupportChatMessage" m ON m."id" = i."messageId"
      JOIN "SupportConversation" c ON c."id" = m."conversationId" JOIN "User" u ON u."id" = c."ownerId"
      WHERE i."messageId" = ${id} AND m."sender" = 'CUSTOMER' AND m."conversationId" = ${threadId} AND ${baleSupportContactCurrent}`;
    const data = imageData(row);
    await this.audit.record({ action: 'support.image.staff-read', entityType: 'SupportChatMessage', entityId: id, actorId: operatorId });
    return data;
  }
}
