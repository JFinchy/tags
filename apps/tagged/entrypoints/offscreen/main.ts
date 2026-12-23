/**
 * The offscreen document (§7.16 rule 9), shared by two jobs. A service worker has no
 * `navigator.getBattery`, so this page reads it and reports `{ level, charging }` whenever either
 * changes (low power mode, §7.14); and it runs the Meaning search model (M4). It exists only while
 * one of the two wants it. It touches no page and no tab.
 *
 * No static imports on purpose: this page must not pull the shared app chunk. The message type below
 * is duplicated from `src/domain/performance/battery-message.ts` and a test keeps them equal.
 */
const BATTERY_MESSAGE_TYPE = 'tagged-battery';

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
}

function send(payload: { supported: boolean; level?: number; charging?: boolean }) {
  chrome.runtime.sendMessage({ type: BATTERY_MESSAGE_TYPE, ...payload }).catch(() => undefined);
}

let lastBattery: (() => void) | undefined;

/**
 * The search model (`src/embed/host.ts`) is imported only when the worker first asks for it. Only
 * the worker may ask: no tab, and no page of ours.
 */
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== 'tagged-offscreen') return false;
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  if (sender.url && !sender.url.endsWith('/background.js')) return false;
  if (message.op === 'battery-report') {
    lastBattery?.();
    return false;
  }
  import('../../src/embed/host')
    .then((host) => host.handle(message))
    .then(respond, (e: unknown) => respond({ ok: false, error: String(e) }));
  return true;
});

async function start() {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> };
  if (typeof nav.getBattery !== 'function') {
    send({ supported: false });
    return;
  }
  try {
    const battery = await nav.getBattery();
    const report = () =>
      send({ supported: true, level: battery.level, charging: battery.charging });
    lastBattery = report;
    report();
    battery.addEventListener('levelchange', report);
    battery.addEventListener('chargingchange', report);
  } catch {
    send({ supported: false });
  }
}
void start();
export {};
