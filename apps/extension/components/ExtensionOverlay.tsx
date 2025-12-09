import React, { useState, useEffect } from 'react';
import { ExtensionModalLayout } from './ExtensionModalLayout';
import { ExtensionTabSearchContent } from './modals/contents/ExtensionTabSearchContent';
import { ExtensionWorkspaceContent } from './modals/contents/ExtensionWorkspaceContent';
import { ExtensionTagManagerContent } from './modals/contents/ExtensionTagManagerContent';
import { ExtensionDeveloperContent } from './modals/contents/ExtensionDeveloperContent';
import browser from 'webextension-polyfill';

type ViewType = 'search' | 'workspaces' | 'tags' | 'developer' | null;

export default function ExtensionOverlay() {
  const [activeView, setActiveView] = useState<ViewType>(null);
  const [theme, setTheme] = useState<string>('forest');

  useEffect(() => {
    const handleMessage = (msg: any) => {
      if (msg.type === 'TOGGLE_TAB_SEARCH') {
        setActiveView(current => current === null ? 'search' : null);
      } else if (msg.type === 'TOGGLE_TAG_MANAGER') {
        setActiveView(current => current === null ? 'tags' : null);
      }
    };

    // Load and sync theme
    const initTheme = async () => {
      const result = await browser.storage.local.get('theme');
      if (result.theme) setTheme(result.theme);
    };
    initTheme();

    const handleStorageChange = (changes: any, area: string) => {
      if (area === 'local' && changes.theme) {
        setTheme(changes.theme.newValue);
      }
    };

    browser.runtime.onMessage.addListener(handleMessage);
    browser.storage.onChanged.addListener(handleStorageChange);
    
    return () => {
      browser.runtime.onMessage.removeListener(handleMessage);
      browser.storage.onChanged.removeListener(handleStorageChange);
    };
  }, []);

  const closeOverlay = () => setActiveView(null);

  if (!activeView) return null;

  return (
    <div data-theme={theme} className="w-full h-full font-sans text-base-content">
      <ExtensionModalLayout
        activeView={activeView}
        onSwitchView={setActiveView}
        onClose={closeOverlay}
      >
        {activeView === 'search' && <ExtensionTabSearchContent />}
        {activeView === 'workspaces' && <ExtensionWorkspaceContent />}
        {activeView === 'tags' && <ExtensionTagManagerContent />}
        {activeView === 'developer' && <ExtensionDeveloperContent />}
      </ExtensionModalLayout>
    </div>
  );
}
