import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    exclude: ['dist/**', 'node_modules/**'],
    passWithNoTests: false,
    clearMocks: true,
    restoreMocks: true,
    env: {
      NODE_ENV: 'test',
      API_PORT: '4000',
      DATABASE_URL: 'postgresql://app:app@localhost:55434/app',
      REDIS_URL: 'redis://localhost:6379',
      CORS_ORIGINS: 'http://localhost:5173',
      AUTH_JWT_ISSUER: 'iranyaragh-api-test',
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
      AUTH_HASH_KEY_VERSION: '7',
      AUTH_HASH_SECRET: 'test-hash-root-secret-0123456789abcdef',
      OBJECT_STORAGE_ENDPOINT: 'https://object-storage.example.com',
      OBJECT_STORAGE_ACCESS_KEY: 'test-access-key',
      OBJECT_STORAGE_SECRET_KEY: 'test-object-secret-key-0123456789abcdefgh',
      OBJECT_STORAGE_BUCKET: 'test-assets',
    },
    coverage: {
      enabled: process.env.CI === 'true',
      provider: 'v8',
      reporter: ['text', 'json-summary', 'lcov'],
      exclude: [
        '**/__tests__/**',
        '**/*.spec.ts',
        '**/*.integration-spec.ts',
        'src/config/env.validation.ts',
        'src/main.ts',
        'src/app.module.ts',
        'src/database/**',
      ],
      thresholds: {
        lines: 73,
        statements: 70,
        functions: 70,
        branches: 62,
        // Sensitive modules must pass independently of the application average.
        'src/modules/access/**': { lines: 92, statements: 88, functions: 82, branches: 77 },
        'src/modules/audit/**': { lines: 98, statements: 98, functions: 98, branches: 86 },
        'src/modules/auth/**': { lines: 91, statements: 88, functions: 91, branches: 79 },
        'src/modules/payments/**': { lines: 91, statements: 91, functions: 91, branches: 80 },
        'src/modules/inventory/**': { lines: 82, statements: 80, functions: 85, branches: 63 },
        'src/modules/orders/**': { lines: 69, statements: 69, functions: 69, branches: 59 },
      },
    },
  },
});
