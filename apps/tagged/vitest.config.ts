import { defineConfig } from 'vitest/config';

// Unit tests (L1/L2/L3). The manifest test needs a build and has its own config
// (vitest.manifest.config.ts), so `pnpm test` stays fast.
export default defineConfig({
  test: {
    name: 'tagged',
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
