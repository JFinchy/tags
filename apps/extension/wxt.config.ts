import react from '@vitejs/plugin-react';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  dev: {
    server: {
      // Pinned off 3000 so this never collides with the Next.js web app dev server.
      port: 3010,
    },
  },
  vite: () => ({
    plugins: [
      react({
        jsxRuntime: 'automatic',
        jsxDev: false,
      }),
    ],
    optimizeDeps: {
      include: ['@tag-manager/core', '@tag-manager/ui'],
    },
  }),
  manifest: {
    name: 'Tag Manager',
    description: 'Smart tab management with intelligent grouping and tagging',
    version: '0.1.0',
    permissions: [
      'tabs',
      'storage',
      'activeTab',
      'scripting',
      'bookmarks',
      'sessions',
      'tabGroups',
      'cookies',
      'notifications',
    ],
    host_permissions: ['<all_urls>'],
    action: {
      default_popup: 'popup/index.html',
      default_title: 'Tag Manager',
    },
    background: {
      service_worker: 'background.js',
      type: 'module',
    },
    web_accessible_resources: [
      {
        resources: ['assets/*'],
        matches: ['<all_urls>'],
      },
    ],
    commands: {
      'open-tab-search': {
        suggested_key: {
          default: 'Ctrl+Shift+P',
          mac: 'Command+Shift+P',
        },
        description: 'Open Tab Search Dialog',
      },
    },
  },
  runner: {
    startUrls: [
      'chrome://extensions',
      'https://example.com',
      'https://google.com',
      'http://localhost:3000',
    ],
    keepProfileChanges: true,
    openDevtools: false,
  },
});
