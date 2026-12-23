import '@testing-library/jest-dom';
import { vi } from 'vitest';

// Mock webextension-polyfill
const browserMock = {
  runtime: {
    sendMessage: vi.fn(),
    id: 'test-id',
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  tabs: {
    query: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    discard: vi.fn(),
    create: vi.fn(),
    move: vi.fn(),
    get: vi.fn(),
  },
  storage: {
    local: {
      get: vi.fn().mockResolvedValue({}),
      set: vi.fn().mockResolvedValue(undefined),
    },
  },
  commands: {
    onCommand: {
      addListener: vi.fn(),
    },
  },
};

// @ts-expect-error
global.browser = browserMock;

// Also mock the module import
vi.mock('webextension-polyfill', () => ({
  default: browserMock,
}));
