import { createRoot } from 'react-dom/client';
import { startUi } from '../../src/ui/ui-switch';
import App from './App';
import './style.css';

const root = document.getElementById('root');
if (!root) throw new Error('Tagged popup root is missing');
void startUi({
  surface: 'popup',
  root: createRoot(root),
  old: <App />,
  pageScreens: () => import('../../src/ui/next/settings/page').then((m) => m.pages),
});

if (import.meta.env.MODE === 'e2e') {
  // Playwright cannot obtain a Page for Chrome's toolbar popup. Let the real surface call the
  // router itself and record the reply in session storage, which the harness page can read.
  const key = 'tagged.e2e.toolbarPopupReply';
  const probe = async () => {
    let reply: unknown;
    try {
      reply = await chrome.runtime.sendMessage({
        type: 'tagged',
        op: 'tags.suggest',
        args: { prefix: '' },
      });
    } catch (error) {
      reply = { ok: false, error: String(error) };
    }
    await chrome.storage.session.set({ [key]: reply });
  };
  void probe().catch(() => undefined);
}
