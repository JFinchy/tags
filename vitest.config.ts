import { defineConfig } from 'vitest/config';

// `pnpm vitest run` at the root runs every unit-test project. Each package
// keeps its own vitest.config.ts and `test` script (used by turbo).
export default defineConfig({
  test: {
    projects: ['packages/core', 'packages/url', 'apps/no-twins', 'apps/tagged'],
  },
});
