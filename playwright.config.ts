import { defineConfig } from '@playwright/test';

/**
 * Extension e2e: real Chromium with the built extension loaded, one test at a
 * time (each test launches its own persistent context). Headless by default;
 * set HEADED=1 to watch. See docs/reset/2026-12-reset-proposal.md §7.8.
 *
 * Build first: `pnpm test:e2e:no-twins` builds No Twins, then runs this.
 * The `web` project returns when apps/web builds again (M5).
 */
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // The dedupe specs open real example.com/.net/.org pages; network timing
  // varies on shared runners, so allow retries there.
  retries: process.env.CI ? 2 : 0,
  timeout: 60_000,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  use: {
    // Tracing is off by default: when No Twins closes a tab mid-navigation,
    // the tracer still holds that page's response and Playwright fails the
    // test with "Object with guid response@… was not bound". Set PW_TRACE=1
    // to record traces while debugging something else.
    trace: process.env.PW_TRACE ? 'on' : 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'extension',
      testIgnore: ['**/tagged-*.spec.ts', '**/parity/**'],
      use: { browserName: 'chromium' },
    },
    {
      // Tagged uses a local server and no external network, so a failure is a real failure:
      // never retried, so a flake surfaces instead of being masked.
      name: 'tagged',
      testMatch: '**/tagged-*.spec.ts',
      retries: 0,
      use: { browserName: 'chromium' },
    },
    {
      // The prototype against the new interface: file pages only, no build, never retried.
      name: 'parity',
      testMatch: '**/parity/**/*.spec.ts',
      retries: 0,
      // Every test makes its own pages, so they run beside each other (test:parity: 2 workers).
      fullyParallel: true,
    },
  ],
});
