// Test setup file for Vitest

import { afterEach, beforeEach, vi } from 'vitest';

// Mock webextension-polyfill for tests
vi.mock('webextension-polyfill', () => ({
  default: {
    provider: {
      local: {
        get: vi.fn(),
        set: vi.fn(),
        remove: vi.fn(),
        clear: vi.fn(),
      },
      sync: {
        get: vi.fn(),
        set: vi.fn(),
        remove: vi.fn(),
        clear: vi.fn(),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
    tabs: {
      query: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      move: vi.fn(),
      discard: vi.fn(),
      captureVisibleTab: vi.fn(),
      onCreated: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
      onUpdated: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
      onRemoved: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
      onActivated: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
      onMoved: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
    windows: {
      getAll: vi.fn(),
      getCurrent: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      onCreated: {
        addListener: vi.fn(),
      },
      onRemoved: {
        addListener: vi.fn(),
      },
      onFocusChanged: {
        addListener: vi.fn(),
      },
    },
    runtime: {
      sendMessage: vi.fn(),
      getManifest: vi.fn(),
      getURL: vi.fn(),
      onMessage: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
      onInstalled: {
        addListener: vi.fn(),
      },
      onStartup: {
        addListener: vi.fn(),
      },
    },
    permissions: {
      request: vi.fn(),
      contains: vi.fn(),
      remove: vi.fn(),
      onAdded: {
        addListener: vi.fn(),
      },
      onRemoved: {
        addListener: vi.fn(),
      },
    },
  },
}));

// Mock NodeJS timeout for browser compatibility
(globalThis as any).NodeJS = (globalThis as any).NodeJS || {};

// Setup fake timers for debounce/throttle tests
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
