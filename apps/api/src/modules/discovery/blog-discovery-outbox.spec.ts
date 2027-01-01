import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import { drainBlogDiscovery } from './blog-discovery-outbox';

const origin = 'https://example.com';
function harness(rows: { slug: string; attempts: number; outcome?: string }[]) {
  const updateMany = vi.fn();
  const db = { $queryRaw: vi.fn(async () => rows), $transaction: vi.fn(), blogDiscoveryIntent: { updateMany } };
  return { db: db as unknown as PrismaService, updateMany };
}

describe('Blog discovery leases', () => {
  it('refuses poisoned origins, paths, expired leases and empty batches', async () => {
    const submit = vi.fn();
    const { db, updateMany } = harness([
      { slug: '../admin', attempts: 0 }, { slug: 'a?private=1', attempts: 0 },
      { slug: 'valid', attempts: 1, outcome: 'UNKNOWN' },
    ]);
    await expect(drainBlogDiscovery(db, origin + '/path', submit)).rejects.toThrow();
    expect(await drainBlogDiscovery(db, origin, submit)).toBe(3);
    expect(updateMany.mock.calls.map(([x]) => x.data.outcome)).toEqual(['DEAD', 'DEAD', 'UNKNOWN']);
    expect(await drainBlogDiscovery(harness([]).db, origin, submit)).toBe(0);
    expect(submit).not.toHaveBeenCalled();
  });

  it('bounds retries and sends only canonical article URLs', async () => {
    const { db, updateMany } = harness([{ slug: 'لولا', attempts: 0 }, { slug: 'last', attempts: 4 }]);
    const submit = vi.fn().mockResolvedValue('RETRY');
    const start = Date.now();
    await drainBlogDiscovery(db, origin, submit);
    expect(submit).toHaveBeenCalledWith([origin + '/blog/' + encodeURIComponent('لولا'), origin + '/blog/last'], expect.any(AbortSignal));
    const [first, last] = updateMany.mock.calls;
    expect(first[0].data).toMatchObject({ attempts: 1, outcome: null });
    expect(first[0].data.dueAt.getTime()).toBeGreaterThanOrEqual(start + 60000);
    expect(last[0].data).toMatchObject({ attempts: 5, outcome: 'DEAD' });
  });

  it('never treats an uncertain transport outcome as acceptance', async () => {
    const { db, updateMany } = harness([{ slug: 'article', attempts: 0 }]);
    await drainBlogDiscovery(db, origin, async () => { throw new Error('sensitive'); });
    expect(updateMany.mock.calls[0][0].data.outcome).toBe('UNKNOWN');
    expect(JSON.stringify(updateMany.mock.calls)).not.toContain('sensitive');
  });
});
