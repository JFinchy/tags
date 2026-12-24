import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { startUi } from '../../src/ui/ui-switch';
import App from './App';
import './style.css';

const POPOVER_PORT_NAME = 'tagged-popover';
let unloading = false;
window.addEventListener('pagehide', () => {
  unloading = true;
});

function connectPopoverPort(): void {
  if (unloading) return;
  let authorized = false;
  try {
    const port = browser.runtime.connect({ name: POPOVER_PORT_NAME });
    port.onMessage.addListener((msg: unknown) => {
      if (msg && typeof msg === 'object' && (msg as { ok?: unknown }).ok === true) {
        authorized = true;
      }
    });
    port.onDisconnect.addListener(() => {
      // Only reconnect if this port was previously authorized (service worker restart),
      // never when the worker rejected an unauthorized iframe.
      if (authorized && !unloading) {
        setTimeout(connectPopoverPort, 50);
      }
    });
  } catch {
    // Extension context unavailable.
  }
}

connectPopoverPort();

const root = document.getElementById('root');
if (!root) throw new Error('Tagged popover root is missing');
void startUi({ surface: 'popover', root: createRoot(root), old: <App /> });
