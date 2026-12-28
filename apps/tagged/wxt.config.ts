import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'wxt';
// Side-effect import so the module's `declare module 'wxt'` augmentation
// (which adds the `react` config key below) is picked up by tsc.
import '@wxt-dev/module-react';
import { chunkFor } from './src/bundling/chunks';
import { nestScope } from './src/bundling/nest-css';

// WXT's manifest types predate `use_dynamic_url`; a variable (not a literal) skips the excess
// property check while the shape stays Chrome's.
const WEB_ACCESSIBLE_RESOURCES = [
  {
    resources: ['popover.html', 'popover/*'],
    matches: ['<all_urls>'],
    use_dynamic_url: true,
  },
];

// Meaning search's runtime: the WASM-only build of ONNX Runtime, shipped inside the package.
const transformers = createRequire(
  createRequire(import.meta.url).resolve('@huggingface/transformers')
);
const ORT_DIST = path.dirname(transformers.resolve('onnxruntime-web/wasm'));
const ORT_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];

/**
 * transformers.js defaults its runtime to a CDN. Tagged always sets `wasmPaths` to the package, and
 * this takes the remote URL out of the shipped code as well (the build test asserts it).
 */
const noRemoteRuntime = {
  name: 'tagged-no-remote-runtime',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!id.includes('transformers.web')) return undefined;
    const remote = `https://cdn.jsdelivr.net/npm/onnxruntime-web@\${ONNX_ENV.versions.web}/dist/`;
    if (!code.includes(remote)) throw new Error('transformers.js changed: check its remote URLs');
    return code.replace(remote, '/ort/');
  },
};

const smallerStyles = {
  name: 'tagged-smaller-styles',
  enforce: 'post' as const,
  generateBundle(_options: unknown, bundle: Record<string, { type: string; source?: unknown }>) {
    for (const [name, file] of Object.entries(bundle)) {
      if (name.endsWith('.css') && file.type === 'asset' && typeof file.source === 'string') {
        file.source = nestScope(file.source);
      }
    }
  },
};

/** The only suggested key (ui-plan, decision 4). Chrome drops it if another extension has it. */
const OPEN_KEY = { default: 'Alt+T' };

export default defineConfig({
  vite: () => ({
    resolve: {
      alias: { 'onnxruntime-web/webgpu': path.join(ORT_DIST, 'ort.wasm.min.mjs') },
    },
    plugins: [noRemoteRuntime, smallerStyles],
  }),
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
    'build:publicAssets'(_wxt, files) {
      for (const name of ORT_FILES) {
        files.push({ absoluteSrc: path.join(ORT_DIST, name), relativeDest: `ort/${name}` });
      }
    },
    // The e2e harness page exists only in `wxt build --mode e2e`. Dropping the entrypoint here
    // (with the `import.meta.env.MODE` checks in the worker and the page) keeps every test hook
    // out of the production build; tests/build-artefacts.test.ts asserts it.
    'entrypoints:resolved'(wxt, entrypoints) {
      if (wxt.config.mode === 'e2e') return;
      for (let i = entrypoints.length - 1; i >= 0; i -= 1) {
        const name = entrypoints[i]?.name;
        if (name === 'harness' || name === 'parity') entrypoints.splice(i, 1);
      }
    },
    // Only the HTML pages build (not the background worker, which inlines its imports).
    'vite:build:extendConfig'(entrypoints, config) {
      if (!entrypoints.some((e) => e.inputPath.endsWith('.html'))) return;
      config.build ??= {};
      config.build.rollupOptions ??= {};
      config.build.rollupOptions.output = {
        // Everything the popover page can load is emitted under popover/, so
        // web_accessible_resources can expose just `popover.html` and `popover/*`. The full tab and
        // popup keep their entry chunks in chunks/ but load the rest from popover/ too.
        manualChunks: (id, { getModuleInfo }) =>
          chunkFor(id, (module) => getModuleInfo(module) ?? undefined),
        entryFileNames: (chunk) =>
          chunk.name === 'popover' ? 'popover/[name]-[hash].js' : 'chunks/[name]-[hash].js',
        // Everything else the pages load on the way: the old interface's chunk, the new one's
        // chunks and WXT's virtual helper. Only the model runtime and the
        // screens kept from websites stay out of reach.
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some((id) =>
            /@huggingface|onnxruntime|\/src\/ui\/next\/(settings|site)\/page\//.test(id)
          )
            ? 'chunks/[name]-[hash].js'
            : 'popover/[name]-[hash].js',
        // Stylesheets, fonts and images: the dialog must reach them.
        assetFileNames: 'popover/[name]-[hash][extname]',
      };
    },
  },
  manifest: {
    name: 'Tagged',
    description: 'Tabs you can find again: stash to bookmarks, tag, and jump.',
    version: '0.0.1',
    // The new interface (docs/reset/mockups/2026-12-ui-v2.html) draws tags with `clip-path: shape()`
    // and uses the styleable select (`appearance: base-select`): both arrived in Chrome 135.
    minimum_chrome_version: '135',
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
      // M4: the archive index and its vectors must not be evicted under storage pressure.
      // No install warning.
      'unlimitedStorage',
      // M4b: the screens' work areas, for window tiling (§7.15). No install warning.
      'system.display',
      // Site icons in Reading, from Chrome's own cache (`_favicon/`): no request, and no new
      // install warning beside `tabs`. Never make `_favicon` web accessible: a page could read
      // browsing history from it.
      'favicon',
    ],
    // M4: bundled WASM for the search model. `wasm-unsafe-eval` allows compiling WebAssembly only:
    // no remote script, no JavaScript `eval`. Approved by the user; nothing may be added to it.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    // M2b-2: a notification when snoozed tabs come back. OPTIONAL, so the install warning list is
    // unchanged; the settings toggle requests it from its click handler.
    // M3: `cookies` for auth profiles (§3.8), also optional and also requested from a click
    // (the Developer card's profile-access toggle, §7.2). Sorted like the snapshot test.
    // M4-3b: `sessions` lists tabs from the person's other devices, asked from its Settings click.
    // M4b-3: `management` (pause the extensions the person picked in low power; Chrome warns) and
    // `browsingData` (clear a dev environment's site data), each asked from its own click.
    optional_permissions: ['browsingData', 'cookies', 'management', 'notifications', 'sessions'],
    // M3: the default scoped hosts of a profile pattern (§7.2) — localhost and 127.0.0.1 only,
    // portless so every port is covered. Optional: no install warning, requested from the same
    // click as `cookies`. User-added dev hosts are requested at runtime, never declared here.
    // M4 adds all sites, only for "index the text of every stashed page", asked from its click.
    optional_host_permissions: ['http://localhost/*', 'http://127.0.0.1/*', '<all_urls>'],
    commands: {
      'open-palette': { description: 'Open the Tagged palette', suggested_key: OPEN_KEY },
      'previous-tab': { description: 'Jump to the previous tab' },
      'stash-tab': { description: 'Stash current tab (both panes of a split)' },
      'tag-tab': { description: 'Tag current tab' },
      // M4b: split view and tiling (§7.15). Bound by the person or not at all.
      'swap-panes': { description: 'Swap split view sides' },
      'tile-halves': { description: 'Tile windows in halves' },
      'tile-left': { description: 'This window: left half' },
      'tile-right': { description: 'This window: right half' },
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
