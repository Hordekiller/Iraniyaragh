import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['prisma/shipping-financial-observation.committed.test.ts'],
    passWithNoTests: false,
    testTimeout: 20000,
    hookTimeout: 20000,
    fileParallelism: false,
  },
});
