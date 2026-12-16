import { defineConfig } from 'vitest/config';

// Pure-logic tests only (no WXT/browser runtime needed yet).
export default defineConfig({
  test: {
    name: 'no-twins',
    environment: 'node',
    include: ['services/**/*.test.ts'],
  },
});
