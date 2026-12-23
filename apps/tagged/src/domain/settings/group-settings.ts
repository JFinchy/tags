import type { ChromeApi, StorageChange } from '../../platform/chrome-api';
import { InvalidSettingsError, SETTINGS_KEY } from './shelf-settings';

/**
 * The `groups` section of the settings object (§7.9 "Tabs & groups", §7.11), next to `shelf`,
 * `tags`, `search` and `duplicates` under the same `storage.sync` key. Same rules as the other
 * sections: a read never throws and checks each field alone; a write replaces only this section
 * and keeps every other section and unknown key.
 *
 * `suspendCollapsed`: how long a group stays collapsed before its tabs are unloaded from memory.
 * Off by default (§8 Q5: nothing happens to a person's tabs until they ask).
 */

export const COLLAPSED_SUSPEND_CHOICES = ['off', '10m', '1h'] as const;
export type CollapsedSuspend = (typeof COLLAPSED_SUSPEND_CHOICES)[number];

export const WORKSPACE_OPEN_CHOICES = ['group', 'window'] as const;

export interface GroupSettings {
  suspendCollapsed: CollapsedSuspend;
  /** Where "open workspace" puts the group (§7.9 "Tabs & groups"). */
  workspaceOpen: (typeof WORKSPACE_OPEN_CHOICES)[number];
  /** Collapse other workspaces' groups on open or jump. */
  collapseOthers: boolean;
  /** A group titled like a workspace is that workspace's group. */
  linkByTitle: boolean;
}

export const DEFAULT_GROUP_SETTINGS: GroupSettings = {
  suspendCollapsed: 'off',
  workspaceOpen: 'group',
  collapseOthers: false,
  linkByTitle: true,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseGroupSettings(stored: unknown): GroupSettings {
  const raw = isRecord(stored) && isRecord(stored.groups) ? stored.groups : {};
  return {
    suspendCollapsed: (COLLAPSED_SUSPEND_CHOICES as readonly unknown[]).includes(
      raw.suspendCollapsed
    )
      ? (raw.suspendCollapsed as CollapsedSuspend)
      : DEFAULT_GROUP_SETTINGS.suspendCollapsed,
    workspaceOpen: raw.workspaceOpen === 'window' ? 'window' : 'group',
    collapseOthers: raw.collapseOthers === true,
    linkByTitle: raw.linkByTitle !== false,
  };
}

/** Never rejects. `ok: false` means the defaults are in effect because `storage.sync` failed. */
export async function readGroupSettings(
  api: ChromeApi
): Promise<{ settings: GroupSettings; ok: boolean }> {
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    return { settings: parseGroupSettings(stored), ok: true };
  } catch {
    return { settings: { ...DEFAULT_GROUP_SETTINGS }, ok: false };
  }
}

export function validateGroupPatch(patch: unknown): Partial<GroupSettings> {
  if (!isRecord(patch) || Object.getPrototypeOf(patch) !== Object.prototype) {
    throw new InvalidSettingsError('settings patch must be a plain object');
  }
  const out: Partial<GroupSettings> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (
      key === 'suspendCollapsed' &&
      (COLLAPSED_SUSPEND_CHOICES as readonly unknown[]).includes(value)
    ) {
      out.suspendCollapsed = value as CollapsedSuspend;
    } else if (
      key === 'workspaceOpen' &&
      (WORKSPACE_OPEN_CHOICES as readonly unknown[]).includes(value)
    ) {
      out.workspaceOpen = value as GroupSettings['workspaceOpen'];
    } else if ((key === 'collapseOthers' || key === 'linkByTitle') && typeof value === 'boolean') {
      out[key] = value;
    } else {
      throw new InvalidSettingsError(`invalid groups setting: ${key}`);
    }
  }
  return out;
}

export async function updateGroupSettings(
  api: ChromeApi,
  patch: Partial<GroupSettings>
): Promise<GroupSettings> {
  let stored: unknown;
  try {
    stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch {
    stored = undefined;
  }
  const root = isRecord(stored) ? stored : {};
  const raw = isRecord(root.groups) ? root.groups : {};
  const next = { ...parseGroupSettings(stored), ...patch };
  await api.storage.sync.set({ [SETTINGS_KEY]: { ...root, groups: { ...raw, ...next } } });
  return next;
}

export function subscribeGroupSettings(
  api: ChromeApi,
  listener: (settings: GroupSettings) => void
): () => void {
  return api.storage.onChanged((changes: Record<string, StorageChange>, area) => {
    if (area !== 'sync') return;
    const change = changes[SETTINGS_KEY];
    if (change) listener(parseGroupSettings(change.newValue));
  });
}
