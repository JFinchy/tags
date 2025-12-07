import ReactDOM from 'react-dom/client';
import ExtensionOverlay from '@/components/ExtensionOverlay';
import '@/styles/popup.css';

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    const ui = await createShadowRootUi(ctx, {
      name: 'tag-manager-modal',
      position: 'modal',
      zIndex: 2147483647, // Max z-index
      onMount: (container) => {
        // Create a root element for React to render into
        const wrapper = document.createElement('div');
        container.append(wrapper);

        const root = ReactDOM.createRoot(wrapper);
        root.render(<ExtensionOverlay />);
        return root;
      },
      onRemove: (root) => {
        root.unmount();
      },
    });
    
    ui.mount();
  },
});