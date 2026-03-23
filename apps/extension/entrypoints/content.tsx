import React from 'react';
import ReactDOM from 'react-dom/client';
import ExtensionOverlay from '@/components/ExtensionOverlay';
import { TagManagerProvider } from '@tag-manager/ui';
import '@/styles/popup.css';

// Immediate log to confirm script injection
console.log('🏷️ Tag Manager Content Script - Injected and Loading...');

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    console.log('🏷️ Tag Manager Content Script - Main Executing');
    
    try {
      // Create Shadow Root UI
      const ui = await createShadowRootUi(ctx, {
        name: 'tag-manager-modal',
        position: 'modal',
        zIndex: 2147483647,
        onMount: (container) => {
          console.log('🏷️ Tag Manager Content Script - Mounting React UI');
          const wrapper = document.createElement('div');
          wrapper.id = 'tm-root-wrapper';
          wrapper.style.width = '100vw';
          wrapper.style.height = '100vh';
          container.append(wrapper);

          const root = ReactDOM.createRoot(wrapper);
          
          // Use React.createElement to bypass any JSX compiler issues with jsxDEV in production
          root.render(
            React.createElement(TagManagerProvider, { isMock: false }, 
              React.createElement(ExtensionOverlay, null)
            )
          );
          
          return root;
        },
        onRemove: (root) => {
          root.unmount();
        },
      });
      
      ui.mount();
      console.log('🏷️ Tag Manager Content Script - UI Mounted');

      // Force host element to have max z-index and fixed position
      const host = document.querySelector('tag-manager-modal');
      if (host instanceof HTMLElement) {
        host.style.setProperty('z-index', '2147483647', 'important');
        host.style.setProperty('position', 'fixed', 'important');
        host.style.setProperty('top', '0', 'important');
        host.style.setProperty('left', '0', 'important');
        host.style.setProperty('width', '100vw', 'important');
        host.style.setProperty('height', '100vh', 'important');
        host.style.setProperty('pointer-events', 'none', 'important'); // Pass through by default
      }

      // Global message logger for debugging
      browser.runtime.onMessage.addListener((msg) => {
        console.log('🏷️ Content Script Global received:', msg.type);
      });

      // Add a small visible load indicator to the document body (OUTSIDE shadow root)
      // This is the absolute confirmation that the script is alive
      const indicator = document.createElement('div');
      indicator.id = 'tm-active-indicator';
      indicator.innerText = '🏷️ Tag Manager Active (Cmd+Shift+P)';
      indicator.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:30px;background:#2a8af6;color:white;z-index:2147483640;pointer-events:none;text-align:center;line-height:30px;font-weight:bold;font-family:sans-serif;opacity:0.9;';
      document.body.appendChild(indicator);
      console.log('🏷️ Blue Bar Indicator added to body');
      
    } catch (err) {
      console.error('🏷️ Tag Manager Content Script Initialization Failed:', err);
    }
  },
});
