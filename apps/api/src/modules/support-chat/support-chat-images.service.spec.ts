import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import type { RateLimitService } from '../auth/rate-limit.service';
import { SupportChatImageService, type SupportImageMessage } from './support-chat-images';

const panel = { key: Buffer.alloc(32), revision: 'test-panel', notBefore: new Date(0),
  pairs: [{ senderId: '11', chatId: '12' }, { senderId: '21', chatId: '22' }] as const };
const threadId = randomUUID();
const marker = 'a'.repeat(64);
const id = randomUUID();
const created: SupportImageMessage = {
  id, createdAt: new Date(), hasImage: true, sender: 'CUSTOMER', content: 'تصویر قطعه یا یراق',
};
const activeFlags = ['SUPPORT_CHAT_IMAGE_ENABLED','SUPPORT_CHAT_ENABLED','SUPPORT_CHAT_LAUNCHER_COMMISSIONED',
  'SUPPORT_CHAT_CONTACT_REQUIRED','SUPPORT_CHAT_BALE_OUTBOX_ENABLED','SUPPORT_CHAT_BALE_PANEL_ENABLED','SUPPORT_CHAT_BALE_OPERATOR_COORDINATION'];
function fixture(...rows: unknown[][]) {
  const read = vi.fn();
  rows.forEach(row => read.mockResolvedValueOnce(row));
  const create = vi.fn();
  const write = vi.fn();
  const audit = { record: vi.fn() };
  const limits = { enforce: vi.fn() };
  const scanner = { scan: vi.fn().mockResolvedValue('CLEAN') };
  const panelReader = vi.fn().mockResolvedValue(panel);
  const transaction = vi.fn(async (cb: (tx: unknown) => unknown) => cb({ $queryRaw: read, $executeRaw: write, supportChatImage: { create } }));
  const service = new SupportChatImageService({ $queryRaw: read, $transaction: transaction } as unknown as PrismaService,
    limits as unknown as RateLimitService, scanner, audit as unknown as AuditLogService, panelReader);
  return { service, read, create, write, transaction, audit, limits, scanner, panelReader };
}
const registered = [{ id: threadId }];
const locked = [{ id: threadId, marker }];
const normalCounts = [{ total: 0n, own: 0n, recent: 0n }];
async function payload() {
  const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#e1e1e1' } }).png().toBuffer();
  return { clientKey: randomUUID(), mime: 'image/png', imageBase64: bytes.toString('base64') };
}

describe('private image orchestration', () => {
  beforeEach(() => {
    activeFlags.forEach(flag => vi.stubEnv(flag, 'true'));
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'false');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('never invokes scanner, write, or external notice for an unregistered customer or disabled/missing config', async () => {
    const body = await payload();
    const f = fixture([]);
    await expect(f.service.append('owner', body)).rejects.toMatchObject({ status: 409 });
    expect(f.scanner.scan).not.toHaveBeenCalled();
    expect(f.transaction).not.toHaveBeenCalled();
    f.panelReader.mockResolvedValueOnce(null);
    await expect(f.service.append('owner', body)).rejects.toMatchObject({ status: 503 });
    expect(f.read).toHaveBeenCalledTimes(1);
    vi.stubEnv('SUPPORT_CHAT_IMAGE_ENABLED', 'false');
    await expect(f.service.append('owner', body)).rejects.toMatchObject({ status: 404 });
    expect(f.limits.enforce).toHaveBeenCalledTimes(2);
  });

  it('confirms registration under lock and refuses a changed panel revision or revoked contact', async () => {
    const body = await payload();
    const f = fixture(registered);
    f.panelReader.mockResolvedValueOnce(panel).mockResolvedValueOnce({ ...panel, revision: 'new-panel' });
    await expect(f.service.append('owner', body)).rejects.toMatchObject({ status: 409 });
    expect(f.transaction).not.toHaveBeenCalled();
    const changed = fixture(registered, []);
    await expect(changed.service.append('owner', body)).rejects.toMatchObject({ status: 409 });
    expect(changed.create).not.toHaveBeenCalled();
    expect(changed.write).not.toHaveBeenCalled();
  });

  it('normalizes source then commits a private message, attachment, generic notice and safe audit in one transaction', async () => {
    const body = await payload();
    const f = fixture(registered, locked, [], [1], normalCounts);
    f.read.mockImplementationOnce((_sql, generatedId: string) => Promise.resolve([{ ...created, id: generatedId }]));
    const result = await f.service.append('owner', body);
    expect(result).toEqual({ ...created, id: expect.any(String) });
    expect(f.scanner.scan).toHaveBeenCalledWith(Buffer.from(body.imageBase64, 'base64'));
    expect(f.limits.enforce).toHaveBeenCalledWith({ dimension: 'support-image:upload', context: 'identifier', value: 'owner' });
    const attachment = f.create.mock.calls[0][0].data;
    expect(attachment.messageId).toBe(result.id);
    expect(Buffer.from(attachment.bytes).subarray(0, 3).toString('hex')).toBe('ffd8ff');
    expect(attachment.width).toBe(40);
    expect(attachment.height).toBe(30);
    expect(f.write).toHaveBeenCalledTimes(1);
    expect(f.audit.record).toHaveBeenCalledWith({ action: 'support.image.append', entityType: 'SupportChatMessage', entityId: result.id, actorId: 'owner' }, expect.anything());
    expect(JSON.stringify(f.audit.record.mock.calls[0][0])).not.toContain(body.imageBase64);
  });

  it('replays only the same source and contact generation, with no duplicate creation', async () => {
    const body = await payload();
    const sha = createHash('sha256').update(Buffer.from(body.imageBase64, 'base64')).digest('hex');
    const replay = fixture(registered, locked, [{ ...created, marker, uploadDigest: sha }]);
    expect(await replay.service.append('owner', body)).toEqual(created);
    expect(replay.create).not.toHaveBeenCalled();
    expect(replay.write).not.toHaveBeenCalled();
    for (const row of [{ ...created, marker, uploadDigest: 'different' }, { ...created, marker: 'different', uploadDigest: sha }]) {
      const mismatch = fixture(registered, locked, [row]);
      await expect(mismatch.service.append('owner', body)).rejects.toMatchObject({ status: 409 });
      expect(mismatch.write).not.toHaveBeenCalled();
    }
  });

  it.each([{ total: 400n, own: 0n, recent: 0n, status: 409 }, { total: 10n, own: 10n, recent: 0n, status: 409 },
    { total: 5n, own: 2n, recent: 8n, status: 429 }])('fails before any write at capacity or abuse ceiling', async counts => {
    const f = fixture(registered, locked, [], [1], [counts]);
    await expect(f.service.append('owner', await payload())).rejects.toMatchObject({ status: counts.status });
    expect(f.create).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });

  it('serves only bounded bytes after owner or staff projection and audits staff without image content', async () => {
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
    const projection = { mime: 'image/jpeg', imageBase64: bytes.toString('base64') };
    const f = fixture([{ bytes }], [{ bytes }], []);
    expect(await f.service.ownerImage('owner', id)).toEqual(projection);
    expect(await f.service.staffImage('operator', threadId, id)).toEqual(projection);
    expect(f.read.mock.calls[0]).toContain('owner');
    expect(f.read.mock.calls[1]).toContain(threadId);
    expect(f.audit.record).toHaveBeenCalledWith({ action: 'support.image.staff-read', entityType: 'SupportChatMessage', entityId: id, actorId: 'operator' });
    await expect(f.service.ownerImage('foreign', id)).rejects.toMatchObject({ status: 404 });
    await expect(f.service.ownerImage('owner', 'invalid')).rejects.toMatchObject({ status: 404 });
  });
});
