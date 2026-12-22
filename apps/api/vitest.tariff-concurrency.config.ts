import { defineConfig } from 'vitest/config';
// Explicitly isolated committed-record rehearsal; standard integration suite
// rolls back fixtures and does not discover this file.
export default defineConfig({test:{
  include:['prisma/shipping-tariff-draft.committed.test.ts'],
  passWithNoTests:false,fileParallelism:false,testTimeout:30000,hookTimeout:15000,
}});
