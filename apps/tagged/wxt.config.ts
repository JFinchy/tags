import { defineConfig } from 'wxt';
// Side-effect import so the module's `declare module 'wxt'` augmentation
// (which adds the `react` config key below) is picked up by tsc.
import '@wxt-dev/module-react';

// WXT's manifest types predate `use_dynamic_url`; a variable (not a literal) skips the excess
// property check while the shape stays Chrome's.
const WEB_ACCESSIBLE_RESOURCES = [
  {
    resources: ['popover.html', 'popover/*'],
    matches: ['<all_urls>'],
    use_dynamic_url: true,
  },
];

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  react: {
    vite: {
      jsxRuntime: 'automatic',
    },
  },
  dev: {
    server: {
      // 3000 web app, 3010 legacy extension, 3020 No Twins.
      port: 3030,
    },
  },
  hooks: {
    // The e2e harness page exists only in `wxt build --mode e2e`. Dropping the entrypoint here
    // (with the `import.meta.env.MODE` checks in the worker and the page) keeps every test hook
    // out of the production build; tests/build-artefacts.test.ts asserts it.
    'entrypoints:resolved'(wxt, entrypoints) {
      if (wxt.config.mode === 'e2e') return;
      for (let i = entrypoints.length - 1; i >= 0; i -= 1) {
        if (entrypoints[i]?.name === 'harness') entrypoints.splice(i, 1);
      }
    },
    // Only the HTML pages build (not the background worker, which inlines its imports).
    'vite:build:extendConfig'(entrypoints, config) {
      if (!entrypoints.some((e) => e.inputPath.endsWith('.html'))) return;
      config.build ??= {};
      config.build.rollupOptions ??= {};
      config.build.rollupOptions.output = {
        // Everything the popover page loads (its entry, the shared React/app chunk and the shared
        // CSS) is emitted under popover/, so web_accessible_resources can expose just
        // `popover.html` and `popover/*`. The full tab and popup keep their entry chunks in chunks/
        // but load the shared code from popover/ too.
        manualChunks(id: string) {
          if (
            id.includes('node_modules') ||
            id.includes('/src/ui/') ||
            id.includes('/src/domain/') ||
            id.includes('.css')
          ) {
            return 'popover/shared';
          }
          return undefined;
        },
        entryFileNames: (chunk) =>
          chunk.name === 'popover' ? 'popover/[name]-[hash].js' : 'chunks/[name]-[hash].js',
        // Shared chunks, including WXT's own virtual helper chunk that every page imports.
        chunkFileNames: (chunk) =>
          chunk.name.startsWith('popover/') || chunk.name.startsWith('_virtual')
            ? `${chunk.name.startsWith('popover/') ? '' : 'popover/'}[name]-[hash].js`
            : 'chunks/[name]-[hash].js',
        // CSS is shared by all three pages, so it lives under popover/ as well.
        assetFileNames: (asset) =>
          asset.names.some((n) => n.endsWith('.css'))
            ? 'popover/styles-[hash][extname]'
            : 'assets/[name]-[hash][extname]',
      };
    },
  },
  manifest: {
    name: 'Tagged',
    description: 'Tabs you can find again: stash to bookmarks, tag, and jump.',
    version: '0.0.1',
    // Only what the shipped code uses (reset proposal §7.2). M1b's command-driven popover uses
    // activeTab + scripting to inject into the active page after an explicit user invocation.
    // M1c adds tabGroups for stashing/restoring tab groups. M2 adds alarms for the Shelf sweep
    // (an install-time permission with no warning).
    // No host_permissions, no content_scripts: pinned by tests/manifest.test.ts.
    permissions: [
      'tabs',
      'bookmarks',
      'storage',
      'activeTab',
      'scripting',
      'tabGroups',
      'alarms',
      // M2b-3. None of these three shows an install warning (§7.2, Chrome's permission list).
      // system.memory: free memory for the memory policy and low power (§7.12, §7.14).
      'system.memory',
      // system.cpu: per-processor times for the CPU trigger of low power (§7.14).
      'system.cpu',
      // offscreen: the one offscreen document reads navigator.getBattery for low power (a worker
      // has no battery API); M4 shares it for embedding workers (§7.16 rule 9).
      'offscreen',
    ],
    // M2b-2: a notification when snoozed tabs come back. OPTIONAL, so the install warning list is
    // unchanged; the settings toggle requests it from its click handler.
    optional_permissions: ['notifications'],
    // No suggested_key yet: the default bindings are an open question (proposal §8 Q2).
    commands: {
      'open-palette': { description: 'Open the Tagged palette' },
      'previous-tab': { description: 'Jump to the previous tab' },
      'stash-tab': { description: 'Stash current tab' },
      'tag-tab': { description: 'Tag current tab' },
    },
    // The omnibox keyword needs no permission (§7.1): `t` then Space searches open tabs and the archive.
    omnibox: { keyword: 't' },
    // The M1 in-page popover iframe loads popover.html into arbitrary pages (§7.2). This grants
    // no page access and no install warning; use_dynamic_url stops pages fingerprinting us.
    web_accessible_resources: WEB_ACCESSIBLE_RESOURCES,
  },
  webExt: {
    keepProfileChanges: true,
    openDevtools: false,
  },
});
