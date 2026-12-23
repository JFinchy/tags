/** Meaning search's choices and the model's state, per device (`storage.local`). Both default off. */
import type { ChromeApi } from '../../platform/chrome-api';
import { MODEL_FILES, type ModelStatus } from './model';

export const MEANING_KEY = 'tagged.meaning';
export const MODEL_STATUS_KEY = 'tagged.meaning.model';

export interface MeaningSettings {
  enabled: boolean;
  /** "Index the text of every stashed page" (needs all-sites access). */
  indexAll: boolean;
}

export async function readMeaningSettings(api: ChromeApi): Promise<MeaningSettings> {
  const raw = (await api.storage.local.get(MEANING_KEY))[MEANING_KEY] as
    | Partial<MeaningSettings>
    | undefined;
  return { enabled: raw?.enabled === true, indexAll: raw?.indexAll === true };
}

export const writeMeaningSettings = (api: ChromeApi, value: MeaningSettings) =>
  api.storage.local.set({ [MEANING_KEY]: value });

export const MODEL_TOTAL = MODEL_FILES.reduce((n, f) => n + f.bytes, 0);
export const ABSENT: ModelStatus = { state: 'absent', received: 0, total: MODEL_TOTAL };

export async function readModelStatus(api: ChromeApi): Promise<ModelStatus> {
  const raw = (await api.storage.local.get(MODEL_STATUS_KEY))[MODEL_STATUS_KEY] as
    | ModelStatus
    | undefined;
  return raw ?? ABSENT;
}

export const writeModelStatus = (api: ChromeApi, status: ModelStatus) =>
  api.storage.local.set({ [MODEL_STATUS_KEY]: status });
