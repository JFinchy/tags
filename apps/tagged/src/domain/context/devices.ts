import type { ChromeApi } from '../../platform/chrome-api';
import { urlVerdict } from '../snapshots/restore';

/**
 * Tabs from the person's other devices (§7.13), behind the optional `sessions` permission. The
 * grant is checked before every read, so a revoked permission simply lists nothing. Read live and
 * never stored. Private sites and pages Tagged cannot open are left out.
 */
export const SESSIONS = { permissions: ['sessions'] };
export const MAX_DEVICE_TABS = 100;

export interface RemoteTab {
  sessionId: string;
  url: string;
  title: string;
  device: string;
  lastModified: number;
}

export const hasSessions = (api: ChromeApi): Promise<boolean> =>
  api.permissions.contains(SESSIONS).catch(() => false);

export async function listDeviceTabs(
  api: ChromeApi,
  isPrivate: (url: string) => boolean
): Promise<RemoteTab[]> {
  if (!(await hasSessions(api))) return [];
  let devices: Awaited<ReturnType<ChromeApi['sessions']['getDevices']>>;
  try {
    devices = await api.sessions.getDevices();
  } catch {
    return [];
  }
  const seen = new Set<string>();
  return devices
    .flatMap((d) => d.tabs.map((t) => ({ ...t, device: d.deviceName })))
    .filter((t) => urlVerdict(t.url) === 'ok' && !isPrivate(t.url))
    .sort((a, b) => b.lastModified - a.lastModified)
    .filter((t) => !seen.has(t.url) && seen.add(t.url))
    .slice(0, MAX_DEVICE_TABS);
}

export async function openDeviceTab(
  api: ChromeApi,
  isPrivate: (url: string) => boolean,
  sessionId: string,
  windowId: number | undefined
): Promise<{ summary: string; closeSurface?: boolean }> {
  const tab = (await listDeviceTabs(api, isPrivate)).find((t) => t.sessionId === sessionId);
  if (!tab) return { summary: 'That tab is no longer available from the other device.' };
  await api.tabs.create({
    url: tab.url,
    active: true,
    ...(windowId === undefined ? {} : { windowId }),
  });
  return { summary: `Opened ${tab.title}`, closeSurface: true };
}
