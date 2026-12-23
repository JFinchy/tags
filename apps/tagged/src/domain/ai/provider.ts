/**
 * The one way to reach a model: the local server, then Chrome's built-in AI, then nothing. Both
 * run on this computer; there is no cloud provider to fall back to. A local server that fails is
 * reported (`problem`), even when the built-in model answered instead.
 */
import type { ChromeApi } from '../../platform/chrome-api';
import type { createBuiltinAi } from './builtin';
import { AiError, type AiProblem, type createLocalClient } from './local';
import { readAiSettings } from './settings';
import { type AiTask, MAX_SUMMARY, MAX_SUMMARY_INPUT, type PublicPage, summaryTask } from './tasks';

export type AiSource = 'local' | 'builtin';

export interface AiAnswer<T> {
  value?: T;
  source?: AiSource;
  /** The local model's name, when `source` is `local`. */
  model?: string;
  problem?: AiProblem;
}

export interface AiProvider {
  kind: AiSource;
  model?: string;
  complete<T>(task: AiTask<T>, signal?: AbortSignal): Promise<T>;
  summarise(page: PublicPage, text: string, signal?: AbortSignal): Promise<string>;
}

export interface ProviderDeps {
  api: ChromeApi;
  local: ReturnType<typeof createLocalClient>;
  builtin: ReturnType<typeof createBuiltinAi>;
}

/** The providers that can do `need` right now, best first. Empty means "none". */
export async function providers(
  deps: ProviderDeps,
  need: 'prompt' | 'summary'
): Promise<AiProvider[]> {
  const out: AiProvider[] = [];
  const config = await readAiSettings(deps.api);
  if (config.server !== 'off' && config.model) {
    out.push({
      kind: 'local',
      model: config.model,
      complete: (task, signal) => deps.local.complete(config, task, signal),
      summarise: (page, text, signal) =>
        deps.local.complete(config, summaryTask(page, text), signal),
    });
  }
  const { builtin } = deps;
  if (await (need === 'prompt' ? builtin.canPrompt() : builtin.canSummarise())) {
    out.push({
      kind: 'builtin',
      complete: (task, signal) => builtin.complete(task, signal),
      async summarise(_page, text, signal) {
        const raw = await builtin.summarise(text.slice(0, MAX_SUMMARY_INPUT), signal);
        const summary = raw.replace(/\s+/g, ' ').trim();
        if (!summary || summary.length > MAX_SUMMARY) throw new AiError('bad-reply');
        return summary;
      },
    });
  }
  return out;
}

export async function firstAnswer<T>(
  chain: readonly AiProvider[],
  ask: (provider: AiProvider) => Promise<T>,
  signal?: AbortSignal
): Promise<AiAnswer<T>> {
  let problem: AiProblem | undefined;
  for (const provider of chain) {
    if (signal?.aborted) return { problem: 'cancelled' };
    try {
      const value = await ask(provider);
      const { kind: source, model } = provider;
      return { value, source, ...(model ? { model } : {}), ...(problem ? { problem } : {}) };
    } catch (e) {
      const code = e instanceof AiError ? e.code : 'bad-reply';
      if (code === 'cancelled') return { problem: code };
      problem ??= code;
    }
  }
  return problem ? { problem } : {};
}
