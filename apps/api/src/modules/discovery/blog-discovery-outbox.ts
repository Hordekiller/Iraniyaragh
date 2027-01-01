import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../database/prisma.service';
import { isCanonicalSlug, parsePublicWebOrigin } from './discovery.policy';

type Outcome = 'ACCEPTED' | 'RETRY' | 'DEAD' | 'UNKNOWN';
type Submit = (urls: readonly string[], signal: AbortSignal) => Promise<Outcome>;
type Claim = { slug: string; attempts: number; outcome: "UNKNOWN" | null };

/**
 * One bounded drain. No network implementation or automatic scheduler is installed.
 * Only explicit retry-safe responses can be retried. A lost response or an
 * expired claim needs reconciliation, even if the provider may have accepted it.
 */
export async function drainBlogDiscovery(db: PrismaService, configuredOrigin: string, submit: Submit) {
  const origin = parsePublicWebOrigin(configuredOrigin, 'production');
  const claim = randomUUID();
  const rows = await db.$queryRaw<Claim[]>`
    WITH due AS (
      SELECT "slug" FROM "BlogDiscoveryIntent"
      WHERE "outcome" IS NULL AND "dueAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
      ORDER BY "dueAt", "slug" LIMIT 50 FOR UPDATE SKIP LOCKED
    )
    UPDATE "BlogDiscoveryIntent" i SET
      "outcome" = CASE WHEN i."claim" IS NOT NULL THEN 'UNKNOWN' END,
      "claim" = ${claim}::uuid, "scheduled" = false,
      "dueAt" = (clock_timestamp() AT TIME ZONE 'UTC') + interval '2 minutes'
    FROM due WHERE i."slug" = due."slug"
    RETURNING i."slug", i."attempts", i."outcome"`;
  const active = rows.filter(row => !row.outcome);
  const valid = active.filter(row => isCanonicalSlug(row.slug));
  let outcome: Outcome = 'UNKNOWN';
  if (valid.length) {
    try {
      outcome = await submit(valid.map(row => origin + '/blog/' + encodeURIComponent(row.slug)), AbortSignal.timeout(10_000));
    } catch {
      // Transport errors can include credentials. Never persist the exception.
      outcome = 'UNKNOWN';
    }
  }
  const now = Date.now();
  if (rows.length) await db.$transaction(rows.map(row => {
    const attempts = row.attempts + 1;
    const result = row.outcome ?? (isCanonicalSlug(row.slug) ? outcome : 'DEAD');
    const retry = result === 'RETRY' && attempts < 5;
    return db.blogDiscoveryIntent.updateMany({
      where: { slug: row.slug, claim },
      data: {
        attempts, claim: null, dueAt: new Date(now + (retry ? 60_000 * 2 ** row.attempts : 0)),
        outcome: retry ? null : result === 'RETRY' ? 'DEAD' : result,
      },
    });
  }));
  return rows.length;
}
