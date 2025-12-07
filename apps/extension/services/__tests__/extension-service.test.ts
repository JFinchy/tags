import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExtensionService } from '../extension-service';
import browser from 'webextension-polyfill';

describe('ExtensionService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getAllTabs', () => {
    it('should fetch tabs and state via message passing', async () => {
      // Mock background response for GET_ALL_TABS
      const mockTabs = [
        { id: 1, title: 'Tab 1', url: 'https://example.com', pinned: false, active: true, windowId: 1, favIconUrl: '' }
      ];
      (browser.runtime.sendMessage as any).mockResolvedValueOnce({
        success: true,
        data: mockTabs,
        timestamp: '2023-01-01T00:00:00.000Z'
      });

      // Mock background response for GET_EXTENSION_STATE
      (browser.runtime.sendMessage as any).mockResolvedValueOnce({
        success: true,
        data: { tabTags: { 1: ['work'] } },
        timestamp: '2023-01-01T00:00:00.000Z'
      });

      const tabs = await ExtensionService.getAllTabs();

      expect(browser.runtime.sendMessage).toHaveBeenCalledWith({ type: 'GET_ALL_TABS', payload: undefined });
      expect(tabs).toHaveLength(1);
      expect(tabs[0].id).toBe(1);
      expect(tabs[0].tags).toEqual(['work']);
    });
  });

  describe('reorderTabs', () => {
    it('should send REORDER_TABS message', async () => {
      (browser.runtime.sendMessage as any).mockResolvedValue({
        success: true,
        timestamp: '2023-01-01T00:00:00.000Z'
      });

      await ExtensionService.reorderTabs(1, 5);

      expect(browser.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'REORDER_TABS',
        payload: { tabId: 1, newIndex: 5 }
      });
    });
  });

  describe('pinTab', () => {
    it('should send PIN_TAB message', async () => {
        (browser.runtime.sendMessage as any).mockResolvedValue({
            success: true,
            timestamp: '2023-01-01T00:00:00.000Z'
        });

        await ExtensionService.pinTab(1, true);

        expect(browser.runtime.sendMessage).toHaveBeenCalledWith({
            type: 'PIN_TAB',
            payload: { tabId: 1, pinned: true }
        });
    });
  });
});
