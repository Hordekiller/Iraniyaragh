import { createRequire } from 'node:module';
import { resolve } from 'node:path';

/** Only a loopback disposable test DB may adjust time; no auth/provider fixture or API shortcut. */
export async function ageTestSession(sessionId: string): Promise<void> {
  const database = new URL(process.env.DATABASE_URL ?? '');
  if (process.env.NODE_ENV !== 'test' || !['localhost', '127.0.0.1'].includes(database.hostname) || !database.pathname.endsWith('_test')) {
    throw new Error('The fresh-auth browser test requires an isolated loopback *_test database.');
  }
  const require = createRequire(resolve(__dirname, '../../apps/api/package.json'));
  const { PrismaClient } = require('@prisma/client') as {
    PrismaClient: new () => {
      session: { update(input: { where: { id: string }; data: { authenticatedAt: Date } }): Promise<unknown> };
      $disconnect(): Promise<void>;
    };
  };
  const prisma = new PrismaClient();
  try {
    await prisma.session.update({ where: { id: sessionId }, data: { authenticatedAt: new Date(Date.now() - 6 * 60_000) } });
  } finally { await prisma.$disconnect(); }
}
