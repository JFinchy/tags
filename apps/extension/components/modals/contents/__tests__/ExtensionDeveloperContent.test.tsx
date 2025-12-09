import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ExtensionDeveloperContent } from '../ExtensionDeveloperContent';
import browser from 'webextension-polyfill';

// Mock webextension-polyfill
vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(),
        set: vi.fn(),
        clear: vi.fn(),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }
    },
    tabs: {
      query: vi.fn(),
      create: vi.fn(),
    },
    scripting: {
      executeScript: vi.fn(),
    },
    runtime: {
      reload: vi.fn(),
    }
  }
}));

describe('ExtensionDeveloperContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default mock returns
    (browser.storage.local.get as any).mockResolvedValue({});
    (browser.tabs.query as any).mockResolvedValue([{ id: 1 }]);
  });

  describe('Navigation', () => {
    it.todo('should render all navigation tabs (Paths, Page Storage, Ext Storage, Actions)', () => {
      // render(<ExtensionDeveloperContent />);
      // expect(screen.getByText('Dev Paths')).toBeInTheDocument();
      // expect(screen.getByText('Storage Manager')).toBeInTheDocument();
      // expect(screen.getByText('Extension Storage')).toBeInTheDocument();
      // expect(screen.getByText('Actions')).toBeInTheDocument();
    });

    it.todo('should switch content when clicking tabs', () => {
      // render(<ExtensionDeveloperContent />);
      // fireEvent.click(screen.getByText('Extension Storage'));
      // expect(screen.getByText('Extension Storage Inspector')).toBeInTheDocument();
    });
  });

  describe('Extension Storage', () => {
    it.todo('should load and display extension storage data', async () => {
      // (browser.storage.local.get as any).mockResolvedValue({
      //   testKey: 'testValue',
      //   settings: { theme: 'dark' }
      // });
      // render(<ExtensionDeveloperContent />);
      // fireEvent.click(screen.getByText('Extension Storage'));
      // await waitFor(() => {
      //   expect(screen.getByText('testKey')).toBeInTheDocument();
      //   expect(screen.getByText('testValue')).toBeInTheDocument();
      // });
    });

    it.todo('should allow deleting a storage key', async () => {
       // ... setup ...
       // fireEvent.click(deleteButton);
       // expect(browser.storage.local.remove).toHaveBeenCalledWith('testKey');
    });
  });

  describe('Dev Paths', () => {
    it.todo('should load and display saved dev paths', () => {
      // ...
    });

    it.todo('should add a new dev path', () => {
      // ...
    });
  });

  describe('Actions', () => {
    it.todo('should clear extension storage when reset button is clicked', () => {
      // ...
    });

    it.todo('should reload extension when reload button is clicked', () => {
      // ...
    });
  });
});
