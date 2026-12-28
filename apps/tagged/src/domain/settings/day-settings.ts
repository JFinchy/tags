import type { ChromeApi } from '../../platform/chrome-api';
import { InvalidSettingsError, SETTINGS_KEY } from './shelf-settings';

/** End of day (`tags-lf75`): the `day` section of the shared settings object. */
export const REMIND_AT = ['never', '17:00', '17:30', '18:00'] as const;
export type RemindAt = (typeof REMIND_AT)[number];

export interface DaySettings {
  /** When Tagged says, in one line of its own, that the day can be wrapped up. */
  remindAt: RemindAt;
}

export const DEFAULT_DAY_SETTINGS: DaySettings = { remindAt: 'never' };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isRemindAt = (v: unknown): v is RemindAt => (REMIND_AT as readonly unknown[]).includes(v);

export function parseDaySettings(stored: unknown): DaySettings {
  const raw = isRecord(stored) && isRecord(stored.day) ? stored.day.remindAt : undefined;
  return { remindAt: isRemindAt(raw) ? raw : DEFAULT_DAY_SETTINGS.remindAt };
}

export function validateDayPatch(patch: unknown): Partial<DaySettings> {
  if (
    !isRecord(patch) ||
    Object.entries(patch).some(([k, v]) => k !== 'remindAt' || !isRemindAt(v))
  ) {
    throw new InvalidSettingsError('invalid day setting');
  }
  return patch as Partial<DaySettings>;
}

/** Never rejects: a storage failure reads as the defaults. */
export async function readDaySettings(api: ChromeApi): Promise<DaySettings> {
  try {
    return parseDaySettings((await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]);
  } catch {
    return { ...DEFAULT_DAY_SETTINGS };
  }
}

/** Writes this section only. The caller holds the `tagged-settings` lock. */
export async function updateDaySettings(
  api: ChromeApi,
  patch: Partial<DaySettings>
): Promise<DaySettings> {
  const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
  const root = isRecord(stored) ? stored : {};
  const next = { ...parseDaySettings(stored), ...validateDayPatch(patch) };
  const day = { ...(isRecord(root.day) ? root.day : {}), ...next };
  await api.storage.sync.set({ [SETTINGS_KEY]: { ...root, day } });
  return next;
}
