import {
  DeveloperModeContent,
  TabSearchContent,
  TagManagerContent,
  UnifiedModalLayout,
  WorkspaceManagerContent,
} from '@tag-manager/ui';
import React, { useEffect, useState } from 'react';
import browser from 'webextension-polyfill';

type ViewType = 'search' | 'workspaces' | 'tags' | 'developer' | null;

export default function ExtensionOverlay() {
  const [activeView, setActiveView] = useState<ViewType>(null);
  const [theme, setTheme] = useState<string>('forest');

  useEffect(() => {
    console.log('ExtensionOverlay mounted, listening for messages...');
    const handleMessage = (msg: any) => {
      console.log('ExtensionOverlay received message:', msg);
      if (msg.type === 'TOGGLE_TAB_SEARCH') {
        setActiveView((current) => {
          const next = current === null ? 'search' : null;
          console.log('Switching view to:', next);
          return next;
        });
      } else if (msg.type === 'TOGGLE_TAG_MANAGER') {
        setActiveView((current) => {
          const next = current === null ? 'tags' : null;
          console.log('Switching view to:', next);
          return next;
        });
      }
    };

    // Load and sync theme
    const initTheme = async () => {
      const result = await browser.storage.local.get('theme');
      if (result.theme) setTheme(result.theme as string);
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

  useEffect(() => {
    // Update host pointer events based on active view
    const host = document.querySelector('tag-manager-modal');
    if (host instanceof HTMLElement) {
      host.style.setProperty('pointer-events', activeView ? 'auto' : 'none', 'important');
    }
  }, [activeView]);

  const closeOverlay = () => setActiveView(null);

  if (!activeView) return null;

  return (
    <div
      data-theme={theme}
      className="fixed inset-0 w-full h-full font-sans text-base-content z-[2147483647] bg-black/40 backdrop-blur-sm flex items-center justify-center pointer-events-auto"
    >
      <div className="shadow-[0_0_50px_rgba(0,0,0,0.5)] rounded-xl overflow-hidden pointer-events-auto">
        <UnifiedModalLayout
          activeView={activeView as any}
          onSwitchView={setActiveView as any}
          onClose={closeOverlay}
          isMock={false}
        >
          {activeView === 'search' && <TabSearchContent />}
          {activeView === 'workspaces' && <WorkspaceManagerContent onClose={closeOverlay} />}
          {activeView === 'tags' && <TagManagerContent />}
          {activeView === 'developer' && <DeveloperModeContent />}
        </UnifiedModalLayout>
      </div>
    </div>
  );
}
