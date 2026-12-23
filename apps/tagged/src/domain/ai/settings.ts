/**
 * The local AI connection, in `storage.local` only: the API key never syncs, is never exported,
 * and is never sent back to a page.
 */
import type { ChromeApi } from '../../platform/chrome-api';
import { isCloudName } from './cloud';
import { parseLocalUrl } from './loopback';

export const AI_KEY = 'tagged.ai';

export type AiServer = 'off' | 'ollama' | 'lmstudio' | 'custom';

export const PRESET_URLS = {
  ollama: 'http://localhost:11434/v1',
  lmstudio: 'http://localhost:1234/v1',
} as const;

export interface AiSettings {
  server: AiServer;
  /** Only meaningful while `server` is not `off`; always a loopback address. */
  url: string;
  model: string;
  apiKey?: string;
}

export const AI_OFF: AiSettings = { server: 'off', url: '', model: '' };

export async function readAiSettings(api: ChromeApi): Promise<AiSettings> {
  const stored = (await api.storage.local.get(AI_KEY))[AI_KEY] as Partial<AiSettings> | undefined;
  if (!stored || !['ollama', 'lmstudio', 'custom'].includes(stored.server ?? '')) return AI_OFF;
  const address = parseLocalUrl(String(stored.url ?? ''));
  if (!address) return AI_OFF;
  const model = String(stored.model ?? '');
  return {
    server: stored.server as AiServer,
    url: address.base,
    model: isCloudName(model) ? '' : model,
    ...(stored.apiKey ? { apiKey: String(stored.apiKey) } : {}),
  };
}

export class AiSettingsError extends Error {}

export interface AiSettingsPatch {
  server?: AiServer;
  url?: string;
  model?: string;
  /** `''` forgets the key. */
  apiKey?: string;
}

export async function writeAiSettings(api: ChromeApi, patch: AiSettingsPatch): Promise<void> {
  const before = await readAiSettings(api);
  const server = patch.server ?? before.server;
  if (server === 'off') return void (await api.storage.local.remove(AI_KEY));
  const preset = server === 'custom' ? undefined : PRESET_URLS[server];
  const url = patch.url ?? (server === before.server ? before.url : (preset ?? ''));
  const address = parseLocalUrl(url);
  if (!address) throw new AiSettingsError('address');
  const moved = address.base !== before.url;
  // A key belongs to the address it was typed for.
  const apiKey = patch.apiKey ?? (moved ? '' : before.apiKey);
  if (apiKey && !/^[\x21-\x7e]{1,500}$/.test(apiKey)) throw new AiSettingsError('key');
  const model = patch.model ?? (moved ? '' : before.model);
  if (model.length > 200 || isCloudName(model)) throw new AiSettingsError('model');
  await api.storage.local.set({
    [AI_KEY]: { server, url: address.base, model, ...(apiKey ? { apiKey } : {}) },
  });
}
