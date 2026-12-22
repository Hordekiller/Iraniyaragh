import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';

// No fixture is committed: immutable revisions cannot be cleaned up by DELETE.
// This also verifies compatibility with the ordinary database integration runner.
describe.sequential('Shipping package catalog database integration', () => {
  const prisma = new PrismaService();
  const rollback = new Error('rollback shipping package catalog fixture');
  let connected = false;
  const sample = {
    revision: 1, status: 'APPROVED', title: 'Measured fixture', emptyWeightGrams: 100,
    innerLengthMm: 200, innerWidthMm: 100, innerHeightMm: 100,
    outerLengthMm: 210, outerWidthMm: 110, outerHeightMm: 110, maxGrossWeightGrams: 1000,
    allowedClasses: '{STANDARD}' as string | null, protectsFragile: false, costRial: null as bigint | null,
    measuredAt: new Date('2026-01-01T10:00:00Z'), reason: 'Measured fixture', requestId: 'fixture',
  };
  type Values = typeof sample;
  type Fixture = {
    tx: Prisma.TransactionClient; actorId: string; code: string;
    insert: (override?: Partial<Values>, customCode?: string, customActor?: string) => Promise<number>;
  };
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect(); connected = true;
  });
  afterAll(async () => { if (connected) await prisma.$disconnect(); });

  function withFixture(run: (fixture: Fixture) => Promise<void>) {
    const suffix = randomUUID().replaceAll('-', '');
    const actorId = `package-fixture-${suffix}`;
    const code = `package-${suffix}`;
    return prisma.$transaction(async tx => {
      await tx.user.create({ data: { id: actorId, email: `${suffix}@example.test`, status: 'ACTIVE', isEmailVerified: true, emailVerifiedAt: new Date(), createdAt: new Date(Date.now() - 60_000) } });
      const insert = (override: Partial<Values> = {}, customCode = code, customActor = actorId) => {
        const row = { ...sample, ...override };
        return tx.$executeRaw`INSERT INTO "ShippingPackageRevision" (
          "id", "code", "revision", "status", "title", "emptyWeightGrams", "innerLengthMm", "innerWidthMm", "innerHeightMm",
          "outerLengthMm", "outerWidthMm", "outerHeightMm", "maxGrossWeightGrams", "allowedClasses", "protectsFragile", "costRial",
          "measuredAt", "reason", "actorId", "requestId"
        ) VALUES (
          ${randomUUID()}, ${customCode}, ${row.revision}, CAST(${row.status} AS "ShippingPackageRevisionStatus"), ${row.title},
          ${row.emptyWeightGrams}, ${row.innerLengthMm}, ${row.innerWidthMm}, ${row.innerHeightMm}, ${row.outerLengthMm},
          ${row.outerWidthMm}, ${row.outerHeightMm}, ${row.maxGrossWeightGrams}, CAST(${row.allowedClasses} AS "ShippingClass"[]),
          ${row.protectsFragile}, ${row.costRial}, CAST(${row.measuredAt} AS TIMESTAMP(3)), ${row.reason}, ${customActor}, ${row.requestId}
        )`;
      };
      await run({ tx, actorId, code, insert });
      throw rollback;
    });
  }
  const sqlError = (code: string) => ({ code: 'P2010', meta: { code } });

  it('keeps unknown and explicitly measured zero cost distinct, and appends lifecycle revisions', async () => {
    await expect(withFixture(async ({ tx, code, insert }) => {
      await insert();
      await insert({ revision: 2, status: 'DRAFT', costRial: 0n });
      await insert({ revision: 3, allowedClasses: '{FRAGILE,LONG}', protectsFragile: true, costRial: 9223372036854775807n });
      await insert({ revision: 4, status: 'RETIRED', costRial: 0n });
      const records = await tx.$queryRaw<{ revision: number; status: string; costRial: bigint | null }[]>`
        SELECT "revision", "status"::text, "costRial" FROM "ShippingPackageRevision"
        WHERE "code" = ${code} ORDER BY "revision"`;
      expect(records).toEqual([
        { revision: 1, status: 'APPROVED', costRial: null },
        { revision: 2, status: 'DRAFT', costRial: 0n },
        { revision: 3, status: 'APPROVED', costRial: 9223372036854775807n },
        { revision: 4, status: 'RETIRED', costRial: 0n },
      ]);
    })).rejects.toBe(rollback);
  });

  const invalidCases: [string, Partial<Values>][] = [
    ['revision zero', { revision: 0 }], ['zero tare', { emptyWeightGrams: 0 }],
    ['gross capacity at tare', { maxGrossWeightGrams: 100 }], ['zero inner dimension', { innerWidthMm: 0 }],
    ['outer smaller than inner', { outerLengthMm: 199 }], ['empty classes', { allowedClasses: '{}' }],
    ['null classes', { allowedClasses: null }], ['duplicate class', { allowedClasses: '{STANDARD,STANDARD}' }],
    ['null class element', { allowedClasses: '{STANDARD,NULL}' }], ['multidimensional classes', { allowedClasses: '{{STANDARD},{LONG}}' }],
    ['noncanonical class array', { allowedClasses: '[2:2]={STANDARD}' }], ['fragile without protection', { allowedClasses: '{FRAGILE}' }],
    ['negative cost', { costRial: -1n }], ['blank title', { title: ' ' }], ['blank reason', { reason: '\t' }],
    ['blank request', { requestId: ' ' }], ['future measurement', { measuredAt: new Date('9999-01-01T00:00:00Z') }],
  ];
  it.each(invalidCases)('rejects invalid %s at the database boundary', async (_label, patch) => {
    await expect(withFixture(async ({ insert }) => { await insert(patch); })).rejects.toMatchObject(sqlError('23514'));
  });
  it('rejects invalid package code', async () => {
    await expect(withFixture(async ({ insert }) => { await insert({}, 'INVALID'); })).rejects.toMatchObject(sqlError('23514'));
  });
  it('rejects unverified actor provenance', async () => {
    await expect(withFixture(async ({ insert }) => { await insert({}, undefined, `missing-${randomUUID()}`); })).rejects.toMatchObject(sqlError('23503'));
  });
  it('rejects duplicate package revision', async () => {
    await expect(withFixture(async ({ insert }) => { await insert(); await insert(); })).rejects.toMatchObject(sqlError('23505'));
  });
  it('rejects modification of recorded revision', async () => {
    await expect(withFixture(async ({ tx, code, insert }) => {
      await insert();
      await tx.$executeRaw`UPDATE "ShippingPackageRevision" SET "costRial" = 10 WHERE "code" = ${code}`;
    })).rejects.toMatchObject(sqlError('23514'));
  });
  it('rejects deletion of recorded revision', async () => {
    await expect(withFixture(async ({ tx, code, insert }) => {
      await insert();
      await tx.$executeRaw`DELETE FROM "ShippingPackageRevision" WHERE "code" = ${code}`;
    })).rejects.toMatchObject(sqlError('23514'));
  });
  it('rejects removal of referenced actor provenance', async () => {
    await expect(withFixture(async ({ tx, actorId, insert }) => {
      await insert();
      await tx.$executeRaw`DELETE FROM "User" WHERE "id" = ${actorId}`;
    })).rejects.toMatchObject({
      code: 'P2010',
      meta: {
        // PostgreSQL 18 distinguishes RESTRICT from earlier FK violations.
        // Match this precise provenance constraint, not arbitrary integrity errors.
        code: expect.stringMatching(/^(23001|23503)$/),
        message: expect.stringContaining('ShippingPackageRevision_actorId_fkey'),
      },
    });
  });
});
