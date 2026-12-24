import {defineConfig} from 'vitest/config';
export default defineConfig({test:{include:['prisma/shipping-tariff-review.committed.test.ts'],passWithNoTests:false,fileParallelism:false,testTimeout:30000,hookTimeout:20000}});
