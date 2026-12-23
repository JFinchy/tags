import { TagManagerProvider } from '@tag-manager/ui';
import React from 'react';
import ReactDOM from 'react-dom/client';
import ExtensionOverlay from '@/components/ExtensionOverlay';
import '@/styles/popup.css';

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    try {
      // Create Shadow Root UI
      const ui = await createShadowRootUi(ctx, {
        name: 'tag-manager-modal',
        position: 'modal',
        zIndex: 2147483647,
        onMount: (container) => {
          const wrapper = document.createElement('div');
          wrapper.id = 'tm-root-wrapper';
          wrapper.style.width = '100vw';
          wrapper.style.height = '100vh';
          container.append(wrapper);

          const root = ReactDOM.createRoot(wrapper);

          // Use React.createElement to bypass any JSX compiler issues with jsxDEV in production
          root.render(
            React.createElement(
              TagManagerProvider,
              { isMock: false },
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
    } catch (err) {
      console.error('🏷️ Tag Manager Content Script Initialization Failed:', err);
    }
  },
});
