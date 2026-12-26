import { defineConfig } from 'vitest/config';

// Run only against an explicitly opted-in fresh dedicated loopback database.
// The test intentionally commits synthetic immutable quote/pack/tariff rows.
export default defineConfig({ test: {
  include: ['prisma/shipping-dynamic-consumption.committed.test.ts'],
  passWithNoTests: false, fileParallelism: false, testTimeout: 30000, hookTimeout: 15000,
} });
