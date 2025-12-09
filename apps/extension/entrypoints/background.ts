import { TabGroupService } from '../services/tab-group-service';

export default defineBackground(() => {
  console.log('Hello background!', { id: browser.runtime.id });

  // --- Event Listeners for Auto-Grouping ---

  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete') {
      TabGroupService.syncTab(tabId);
    }
  });

  browser.tabs.onCreated.addListener((tab) => {
    if (tab.id) {
      TabGroupService.syncTab(tab.id);
    }
  });

  browser.commands.onCommand.addListener((command) => {
    if (command === "open-tab-search") {
      browser.tabs.query({active: true, currentWindow: true}).then((tabs) => {
        if (tabs[0]?.id) {
          browser.tabs.sendMessage(tabs[0].id, { type: "TOGGLE_TAB_SEARCH" });
        }
      });
    }
  });
  
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const handleMessage = async () => {
      try {
        switch (message.type) {
          case 'TEST_MESSAGE':
            return {
              success: true,
              message: 'Background script is working!',
              timestamp: new Date().toISOString()
            };

          case 'GET_ALL_TABS':
            const tabs = await browser.tabs.query({});
            return {
              success: true,
              data: tabs,
              timestamp: new Date().toISOString()
            };

          case 'GET_EXTENSION_STATE':
            const state = await browser.storage.local.get(['workspaces', 'activeWorkspace', 'tabTags', 'tags', 'recentTabs']);
            return {
              success: true,
              data: {
                workspaces: state.workspaces || {},
                activeWorkspace: state.activeWorkspace || 'default',
                tabTags: state.tabTags || {},
                tags: state.tags || [],
                recentTabs: state.recentTabs || []
              },
              timestamp: new Date().toISOString()
            };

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

          case 'DUPLICATE_TAB':
            const tab = await browser.tabs.get(message.payload.tabId);
            await browser.tabs.create({ url: tab.url, active: false });
            return { success: true };

          case 'REORDER_TABS':
            const { tabId: reorderTabId, newIndex } = message.payload;
            await browser.tabs.move(reorderTabId, { index: newIndex });
            return { success: true };

          case 'RELOAD_TAB':
            await browser.tabs.reload(message.payload.tabId);
            return { success: true };

          case 'GET_TAB_GROUPS':
            const groups = await browser.tabGroups.query({});
            return {
              success: true,
              data: groups,
              timestamp: new Date().toISOString()
            };

          case 'GROUP_TABS':
            const newGroupId = await browser.tabs.group({ 
              tabIds: message.payload.tabIds, 
              groupId: message.payload.groupId 
            });
            return { 
              success: true, 
              data: newGroupId,
              timestamp: new Date().toISOString() 
            };

          case 'UPDATE_GROUP':
            await browser.tabGroups.update(
              message.payload.groupId, 
              message.payload.updateProperties
            );
            return { success: true };

          // Tag/Workspace operations just need to update storage, which can be done from client side mostly,
          // but for consistency we can add basic handlers or let the service handle storage directly if allowed.
          // Since ExtensionService seems to use storage.local directly for tags in some places, we'll stick to the patterns implied.
          // But for "ADD_TAG_TO_TAB" which is called via sendMessage in ExtensionService:
          case 'ADD_TAG_TO_TAB':
            const { tabId, tagName } = message.payload;
            const tagData = await browser.storage.local.get(['tabTags']);
            const tabTags = tagData.tabTags || {};
            if (!tabTags[tabId]) tabTags[tabId] = [];
            if (!tabTags[tabId].includes(tagName)) {
              tabTags[tabId].push(tagName);
              await browser.storage.local.set({ tabTags });
              // Trigger sync to update groups
              await TabGroupService.syncTab(tabId);
            }
            return { success: true };
            
          case 'REMOVE_TAG_FROM_TAB':
             const { tabId: tId, tagName: tName } = message.payload;
             const tData = await browser.storage.local.get(['tabTags']);
             const tTags = tData.tabTags || {};
             if (tTags[tId]) {
               tTags[tId] = tTags[tId].filter((t: string) => t !== tName);
               await browser.storage.local.set({ tabTags: tTags });
               // Trigger sync (this might remove it from group if we implemented that logic, 
               // but currently it only ADDS to group. We might want to re-evaluate groupings)
               await TabGroupService.syncTab(tId);
             }
             return { success: true };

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