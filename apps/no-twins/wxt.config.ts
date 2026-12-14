import { defineConfig } from 'wxt';
// Side-effect import so the module's `declare module 'wxt'` augmentation
// (which adds the `react` config key below) is picked up by tsc.
import '@wxt-dev/module-react';

export default defineConfig({
  // @wxt-dev/module-react already registers @vitejs/plugin-react itself;
  // adding it again in vite.plugins double-injects the React Fast Refresh
  // preamble and crashes the transform ("symbol already declared"). Configure
  // it through the module's own `react` config key instead.
  modules: ['@wxt-dev/module-react'],
  react: {
    vite: {
      jsxRuntime: 'automatic',
    },
  },
  dev: {
    server: {
      // Pinned off 3000/3010 (web app / Tag Manager extension) to avoid collisions.
      port: 3020,
    },
  },
  vite: () => ({
    optimizeDeps: {
      include: ['@tag-manager/core', '@tag-manager/ui'],
    },
  }),
  manifest: {
    name: 'No Twins - Stop Duplicate Tabs',
    description:
      'Closes duplicate tabs automatically, without yanking you across windows to do it.',
    version: '0.2.0',
    icons: {
      16: 'icon-16.png',
      32: 'icon-32.png',
      48: 'icon-48.png',
      96: 'icon-96.png',
      128: 'icon-128.png',
    },
    // Deliberately minimal: no host_permissions, no content scripts.
    permissions: ['tabs', 'storage', 'contextMenus', 'windows', 'notifications', 'tabGroups'],
    action: {
      default_popup: 'popup/index.html',
      default_title: 'No Twins',
      default_icon: {
        16: 'icon-16.png',
        32: 'icon-32.png',
        48: 'icon-48.png',
        96: 'icon-96.png',
        128: 'icon-128.png',
      },
    },
    options_ui: {
      page: 'options/index.html',
      open_in_tab: true,
    },
    background: {
      service_worker: 'background.js',
      type: 'module',
    },
  },
  webExt: {
    startUrls: [
      // Clickable links for testing duplicate detection, cross-window/
      // same-window consolidation, batches, and tab groups by hand.
      'http://localhost:3020/test-links.html',
      'chrome://extensions',
      'https://example.com',
      // Same domain, different paths — should NOT match by default.
      'https://en.wikipedia.org/wiki/Cat',
      'https://en.wikipedia.org/wiki/Dog',
      // Same path, different query strings — should NOT match unless
      // "ignore query string" is turned on (globally or per-site).
      'https://duckduckgo.com/?q=cats',
      'https://duckduckgo.com/?q=dogs',
    ],
    keepProfileChanges: true,
    openDevtools: false,
  },
  zip: {
    // package.json's name is "@tag-manager/no-twins"; without this the
    // zip filename comes out as "tag-managerno-twins-...".
    name: 'no-twins',
  },
});
