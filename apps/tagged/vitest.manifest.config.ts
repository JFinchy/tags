import { defineConfig } from 'vitest/config';

// L0 manifest snapshot: inspects the production build in .output/chrome-mv3. Kept out of
// `pnpm test` (which stays fast and build-free); run it with `pnpm test:manifest`, which turbo
// runs after `build` and `build:e2e` (turbo.json), reusing their cached outputs.
export default defineConfig({
  test: {
    name: 'tagged-manifest',
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
