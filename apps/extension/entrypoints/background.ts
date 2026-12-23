import { BrowserStorageProvider, TagService, WorkspaceService } from '@tag-manager/core';
import browser from 'webextension-polyfill';
import { PurgatoryService } from '../services/purgatory-service';
import { TabGroupService } from '../services/tab-group-service';

export default defineBackground(() => {
  console.log('🏷️ Tag Manager Background Script Initialized');

  // Source of truth for workspaces (packages/core), replacing the extension's
  // former ad-hoc reads/writes of the `workspaces` / `activeWorkspace` storage keys.
  const workspaceService = new WorkspaceService(new BrowserStorageProvider('local'));
  const workspaceServiceReady = workspaceService.initialize();

  // Initialize services
  PurgatoryService.init();

  // Log registered commands
  browser.commands.getAll().then((commands) => {
    console.log('Registered commands:', commands);
  });

  browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete') {
      await TabGroupService.syncTab(tabId);

      // Sync Purgatory
      const { tabTags } = await browser.storage.local.get(['tabTags']);
      const tags = tabTags?.[tabId] || [];
      if (tags.length === 0) {
        await PurgatoryService.addToPurgatory(tab);
      } else {
        await PurgatoryService.removeFromPurgatory(tabId);
      }
    }
  });

  browser.tabs.onCreated.addListener(async (tab) => {
    if (tab.id) {
      await TabGroupService.syncTab(tab.id);

      // New tabs are usually untagged
      await PurgatoryService.addToPurgatory(tab);
    }
  });

  browser.tabs.onRemoved.addListener(async (tabId) => {
    await PurgatoryService.removeFromPurgatory(tabId);
  });

  browser.commands.onCommand.addListener((command) => {
    console.log('🏷️ Command received in background:', command);

    // VISIBLE FEEDBACK: Update badge
    browser.action.setBadgeText({ text: 'ON' });
    browser.action.setBadgeBackgroundColor({ color: '#2a8af6' });

    if (command === 'open-tab-search') {
      browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
        const activeTab = tabs[0];
        if (activeTab?.id) {
          console.log('🏷️ Targeting active tab for message:', activeTab.id, activeTab.url);

          if (activeTab.url?.startsWith('chrome://') || activeTab.url?.startsWith('about:')) {
            console.warn('🏷️ Blocked: Cannot send messages to protected browser pages.');
            return;
          }

          console.log('🏷️ Sending TOGGLE_TAB_SEARCH message...');
          browser.tabs
            .sendMessage(activeTab.id, { type: 'TOGGLE_TAB_SEARCH' })
            .then(() => console.log('🏷️ Message sent successfully!'))
            .catch((err) => {
              console.error('🏷️ Failed to send message to tab:', err.message);
              browser.action.setBadgeText({ text: 'ERR' });
              browser.action.setBadgeBackgroundColor({ color: '#ff0000' });

              // Notification fallback
              browser.notifications.create({
                type: 'basic',
                iconUrl: 'assets/icon-128.png',
                title: 'Tag Manager Error',
                message:
                  'Could not open search on this page. Please refresh the page or try another one.',
                priority: 2,
              });
            });
        }
      });
    }
  });

  browser.runtime.onMessage.addListener((message: any, sender, sendResponse) => {
    console.log('Background received message:', message.type, { from: sender.url });
    const handleMessage = async () => {
      try {
        switch (message.type) {
          case 'TEST_MESSAGE':
            return {
              success: true,
              message: 'Background script is working!',
              timestamp: new Date().toISOString(),
            };

          case 'GET_ALL_TABS': {
            const tabs = await browser.tabs.query({});
            return {
              success: true,
              data: tabs,
              timestamp: new Date().toISOString(),
            };
          }

          case 'GET_EXTENSION_STATE': {
            await workspaceServiceReady;
            const state = await browser.storage.local.get([
              'tabTags',
              'recentTabs',
              'theme',
              'archived_tabs',
              'purgatory_state',
            ]);
            const workspaceList = workspaceService.getAllWorkspaces();
            const activeWorkspace = workspaceService.getActiveWorkspace();
            // Fresh instance (not a background-lifetime singleton): tag definitions are also
            // written from the popup/content-script context via ExtensionService, so a cached
            // instance here could serve stale data. See ExtensionService.freshTagService.
            const tagService = new TagService(new BrowserStorageProvider('local'));
            await tagService.initialize();
            return {
              success: true,
              data: {
                workspaces: Object.fromEntries(workspaceList.map((w) => [w.id, w])),
                activeWorkspace: activeWorkspace?.id || 'default',
                tabTags: state.tabTags || {},
                tags: tagService.getAllTags(),
                recentTabs: state.recentTabs || [],
                theme: state.theme || 'forest',
                archivedTabs: state.archived_tabs || [],
                purgatory: state.purgatory_state || {},
              },
              timestamp: new Date().toISOString(),
            };
          }

          case 'ACTIVATE_TAB':
            await browser.tabs.update(message.payload.tabId, { active: true });
            if (message.payload.windowId) {
              await browser.windows.update(message.payload.windowId, { focused: true });
            }
            return { success: true };

          case 'CLOSE_TABS':
            await browser.tabs.remove(message.payload.tabIds);
            return { success: true };

          case 'SUSPEND_TAB':
            await browser.tabs.discard(message.payload.tabId);
            return { success: true };

          case 'PIN_TAB':
            await browser.tabs.update(message.payload.tabId, { pinned: message.payload.pinned });
            return { success: true };

          case 'DUPLICATE_TAB': {
            const tab = await browser.tabs.get(message.payload.tabId);
            await browser.tabs.create({ url: tab.url, active: false });
            return { success: true };
          }

          case 'REORDER_TABS': {
            const { tabId: reorderTabId, newIndex } = message.payload;
            await browser.tabs.move(reorderTabId, { index: newIndex });
            return { success: true };
          }

          case 'RELOAD_TAB':
            await browser.tabs.reload(message.payload.tabId);
            return { success: true };

          case 'GET_TAB_GROUPS': {
            const groups = await browser.tabGroups.query({});
            return {
              success: true,
              data: groups,
              timestamp: new Date().toISOString(),
            };
          }

          case 'GROUP_TABS': {
            const newGroupId = await browser.tabs.group({
              tabIds: message.payload.tabIds,
              groupId: message.payload.groupId,
            });
            return {
              success: true,
              data: newGroupId,
              timestamp: new Date().toISOString(),
            };
          }

          case 'UPDATE_GROUP':
            await browser.tabGroups.update(
              message.payload.groupId,
              message.payload.updateProperties
            );
            return { success: true };

          case 'ADD_TAG_TO_TAB': {
            const { tabId, tagName } = message.payload;
            const tagData = await browser.storage.local.get(['tabTags']);
            const tabTags = tagData.tabTags || {};
            if (!tabTags[tabId]) tabTags[tabId] = [];
            if (!tabTags[tabId].includes(tagName)) {
              tabTags[tabId].push(tagName);
              await browser.storage.local.set({ tabTags });
              await TabGroupService.syncTab(tabId);
              // Remove from Purgatory since it's now tagged
              await PurgatoryService.removeFromPurgatory(tabId);
            }
            return { success: true };
          }

          case 'REMOVE_TAG_FROM_TAB': {
            const { tabId: tId, tagName: tName } = message.payload;
            const tData = await browser.storage.local.get(['tabTags']);
            const tTags = tData.tabTags || {};
            if (tTags[tId]) {
              tTags[tId] = tTags[tId].filter((t: string) => t !== tName);
              await browser.storage.local.set({ tabTags: tTags });
              await TabGroupService.syncTab(tId);

              // If it became untagged, add to Purgatory
              if (tTags[tId].length === 0) {
                const tabObj = await browser.tabs.get(tId);
                if (tabObj) await PurgatoryService.addToPurgatory(tabObj);
              }
            }
            return { success: true };
          }

          case 'UPDATE_WORKSPACE': {
            await workspaceServiceReady;
            const { workspaceId } = message.payload;
            const switchResult = await workspaceService.switchWorkspace(workspaceId);
            return switchResult.success
              ? { success: true }
              : { success: false, message: switchResult.error?.message };
          }

          case 'OPEN_URL':
            await browser.tabs.create({ url: message.payload.url });
            return { success: true };

          case 'GET_PAGE_STORAGE': {
            const [activeTabForStorage] = await browser.tabs.query({
              active: true,
              currentWindow: true,
            });
            if (!activeTabForStorage?.id || !activeTabForStorage.url) {
              return { success: false, message: 'No active tab found' };
            }

            const results = await browser.scripting.executeScript({
              target: { tabId: activeTabForStorage.id },
              func: () => {
                const ls: any[] = [];
                const ss: any[] = [];
                for (let i = 0; i < localStorage.length; i++) {
                  const key = localStorage.key(i);
                  if (key) ls.push({ key, value: localStorage.getItem(key), type: 'localStorage' });
                }
                for (let i = 0; i < sessionStorage.length; i++) {
                  const key = sessionStorage.length;
                  if (key)
                    ss.push({ key, value: sessionStorage.getItem(key), type: 'sessionStorage' });
                }
                return { localStorage: ls, sessionStorage: ss };
              },
            });

            const cookies = await browser.cookies.getAll({
              url: new URL(activeTabForStorage.url).origin,
            });
            const cookieItems = cookies.map((c) => ({
              key: c.name,
              value: c.value,
              type: 'cookie',
              domain: c.domain,
            }));

            return {
              success: true,
              data: {
                ...(results[0]?.result as any),
                cookies: cookieItems,
              },
            };
          }

          case 'SET_STORAGE_ITEM': {
            const [activeTabSet] = await browser.tabs.query({ active: true, currentWindow: true });
            if (!activeTabSet?.id) return { success: false, message: 'No active tab' };

            if (message.payload.type === 'cookie' && activeTabSet.url) {
              await browser.cookies.set({
                url: new URL(activeTabSet.url).origin,
                name: message.payload.key,
                value: message.payload.value,
              });
            } else {
              await browser.scripting.executeScript({
                target: { tabId: activeTabSet.id },
                func: (key: string, value: string, type: string) => {
                  if (type === 'localStorage') localStorage.setItem(key, value);
                  else if (type === 'sessionStorage') sessionStorage.setItem(key, value);
                },
                args: [message.payload.key, message.payload.value, message.payload.type],
              });
            }
            return { success: true };
          }

          case 'REMOVE_STORAGE_ITEM': {
            const [activeTabRemove] = await browser.tabs.query({
              active: true,
              currentWindow: true,
            });
            if (!activeTabRemove?.id) return { success: false, message: 'No active tab' };

            if (message.payload.type === 'cookie' && activeTabRemove.url) {
              await browser.cookies.remove({
                url: new URL(activeTabRemove.url).origin,
                name: message.payload.key,
              });
            } else {
              await browser.scripting.executeScript({
                target: { tabId: activeTabRemove.id },
                func: (key: string, type: string) => {
                  if (type === 'localStorage') localStorage.removeItem(key);
                  else if (type === 'sessionStorage') sessionStorage.removeItem(key);
                },
                args: [message.payload.key, message.payload.type],
              });
            }
            return { success: true };
          }

          case 'GET_EXTENSION_STORAGE': {
            const allStorage = await browser.storage.local.get(null);
            return { success: true, data: allStorage };
          }

          case 'REMOVE_EXTENSION_STORAGE_ITEM':
            await browser.storage.local.remove(message.payload.key);
            return { success: true };

          case 'CLEAR_EXTENSION_STORAGE':
            await browser.storage.local.clear();
            return { success: true };

          case 'RELOAD_EXTENSION':
            browser.runtime.reload();
            return { success: true };

          case 'INJECT_STORAGE_SCRIPT': {
            const [activeTabInject] = await browser.tabs.query({
              active: true,
              currentWindow: true,
            });
            if (!activeTabInject?.id) return { success: false, message: 'No active tab' };

            await browser.scripting.executeScript({
              target: { tabId: activeTabInject.id },
              func: new Function(`return ${message.payload.script}`)() as any,
              args: message.payload.args,
            });
            return { success: true };
          }

          case 'ARCHIVE_TAB':
            await PurgatoryService.archiveTab(message.payload.tabId);
            return { success: true };

          case 'RESTORE_ARCHIVED_TAB':
            await PurgatoryService.restoreTab(message.payload.archiveId);
            return { success: true };

          case 'DELETE_ARCHIVED_TAB': {
            const { archived_tabs = [] } = await browser.storage.local.get(['archived_tabs']);
            const updated = archived_tabs.filter((a: any) => a.id !== message.payload.archiveId);
            await browser.storage.local.set({ archived_tabs: updated });
            return { success: true };
          }

          default:
            return { success: false, message: 'Unknown message type' };
        }
      } catch (error: any) {
        console.error('Background error:', error);
        return { success: false, message: error.message };
      }
    };

    handleMessage().then(sendResponse);
    return true;
  });
});
