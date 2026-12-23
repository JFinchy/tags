/**
 * The offscreen document (§7.16 rule 9). Today it has one job: a service worker has no
 * `navigator.getBattery`, so this page reads it and reports `{ level, charging }` to the worker
 * whenever either changes (low power mode, §7.14). It is created only while low power is Auto with
 * a battery trigger, and closed otherwise. It touches no page and no tab.
 *
 * No imports on purpose: this page must not pull the shared app chunk. The message type below is
 * duplicated from `src/domain/performance/battery-message.ts` and a test keeps them equal.
 */
const BATTERY_MESSAGE_TYPE = 'tagged-battery';

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
}

function send(payload: { supported: boolean; level?: number; charging?: boolean }) {
  chrome.runtime.sendMessage({ type: BATTERY_MESSAGE_TYPE, ...payload }).catch(() => undefined);
}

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
    report();
    battery.addEventListener('levelchange', report);
    battery.addEventListener('chargingchange', report);
  } catch {
    send({ supported: false });
  }
}
void start();
