import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    coverage: {
      include: ['packages/*/src/**/*.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: {
        'packages/core/src/**': {
          lines: 86,
          statements: 86,
          functions: 86,
          branches: 86,
        },
      },
    },
  },
});
