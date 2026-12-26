import {defineConfig} from 'vitest/config';
// Deliberately separate, committed synthetic fixtures require fresh dedicated DB.
export default defineConfig({test:{include:['prisma/shipping-cost-document-review.committed.test.ts'],passWithNoTests:false,fileParallelism:false,testTimeout:30000,hookTimeout:15000}});
