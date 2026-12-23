/**
 * Chrome's built-in AI, on-device. Feature-detected, and used only when already `available`:
 * Tagged never starts Chrome's model download.
 */
import { AiError } from './local';
import { type AiTask, parseReply } from './tasks';

interface Session {
  destroy?(): void;
}
export interface BuiltinGlobals {
  LanguageModel?: {
    availability(): Promise<string>;
    create(
      options?: unknown
    ): Promise<Session & { prompt(input: string, options?: unknown): Promise<string> }>;
  };
  Summarizer?: {
    availability(): Promise<string>;
    create(
      options?: unknown
    ): Promise<Session & { summarize(input: string, options?: unknown): Promise<string> }>;
  };
}

const TIMEOUT_MS = 60_000;
/** Some builds never answer `availability()`; that counts as not there. */
const AVAILABILITY_MS = 2000;

export function createBuiltinAi(globals: BuiltinGlobals) {
  async function available(name: keyof BuiltinGlobals): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | number | undefined;
    try {
      const state = await Promise.race([
        globals[name]?.availability(),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(resolve, AVAILABILITY_MS);
        }),
      ]);
      return state === 'available';
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async function run<T>(signal: AbortSignal | undefined, work: (s: AbortSignal) => Promise<T>) {
    const limit = AbortSignal.timeout(TIMEOUT_MS);
    const both = signal ? AbortSignal.any([signal, limit]) : limit;
    try {
      return await work(both);
    } catch (e) {
      if (signal?.aborted) throw new AiError('cancelled');
      if (limit.aborted) throw new AiError('timeout');
      throw e instanceof AiError ? e : new AiError('bad-reply');
    }
  }

  return {
    canPrompt: () => available('LanguageModel'),
    canSummarise: () => available('Summarizer'),

    complete<T>(task: AiTask<T>, signal?: AbortSignal): Promise<T> {
      return run(signal, async (s) => {
        const session = await globals.LanguageModel?.create({
          initialPrompts: [{ role: 'system', content: task.system }],
          signal: s,
        });
        if (!session) throw new AiError('off');
        try {
          const reply = await session.prompt(task.user, {
            responseConstraint: task.schema,
            signal: s,
          });
          const value = task.parse(parseReply(reply));
          if (value === undefined) throw new AiError('bad-reply');
          return value;
        } finally {
          session.destroy?.();
        }
      });
    },

    summarise(text: string, signal?: AbortSignal): Promise<string> {
      return run(signal, async (s) => {
        const session = await globals.Summarizer?.create({
          type: 'tldr',
          format: 'plain-text',
          length: 'short',
          signal: s,
        });
        if (!session) throw new AiError('off');
        try {
          return await session.summarize(text, { signal: s });
        } finally {
          session.destroy?.();
        }
      });
    },
  };
}
