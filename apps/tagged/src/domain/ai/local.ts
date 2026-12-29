/**
 * The one OpenAI-compatible connector. Every call re-checks the address and the host permission,
 * refuses redirects, has a time limit and a size cap, and fails with a short code only: no reply
 * body, header or key ever reaches an error or a log.
 */
import type { ChromeApi } from '../../platform/chrome-api';
import { isCloudName, isRemoteEntry, nativeRoot } from './cloud';
import { parseLocalUrl } from './loopback';
import { answerOf, askWithoutThinking, chatBody } from './request';
import type { AiSettings } from './settings';
import { type AiTask, parseReply } from './tasks';

export type AiProblem =
  | 'off'
  | 'cloud-model'
  | 'no-model'
  | 'reconnect'
  | 'unreachable'
  | 'timeout'
  | 'cancelled'
  | 'forbidden-origin'
  | 'unauthorized'
  | 'redirect'
  | 'too-large'
  | 'thinking'
  | 'bad-reply';

export class AiError extends Error {
  constructor(
    readonly code: AiProblem,
    readonly status?: number
  ) {
    super(code);
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface LocalDeps {
  api: ChromeApi;
  fetch: FetchLike;
  now?: () => number;
  listTimeoutMs?: number;
  chatTimeoutMs?: number;
}

export const MAX_REPLY_BYTES = 256_000;
/** A stream wraps every few characters in an event, so the wire is many times the reply. */
const MAX_STREAM_BYTES = 8_000_000;
const LIST_TIMEOUT_MS = 5000;
/** For the whole reply, a cold model's load included. Chrome ends a worker's event at 5 minutes. */
const CHAT_TIMEOUT_MS = 120_000;
const MAX_MODELS = 200;
const MAX_CHECKED = 500;
const SHOW_AT_ONCE = 8;
/** How old the model list may be before a call asks again. */
export const LIST_MAX_AGE_MS = 5 * 60_000;

interface Listing {
  at: number;
  /** Models seen on the server that run on this computer. */
  local: Set<string>;
  remote: Set<string>;
}

/** Each decoded piece of the body, up to `max` bytes in all. */
async function read(response: Response, max: number, take: (text: string) => boolean | void) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return void take(decoder.decode());
      size += value.byteLength;
      if (size > max) throw new AiError('too-large');
      if (take(decoder.decode(value, { stream: true }))) return;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new AiError('bad-reply');
  }
}

/**
 * A server-sent event stream put back into the shape of a whole reply. Nothing is returned unless
 * the server said it had finished.
 */
async function readStream(response: Response): Promise<unknown> {
  let pending = '';
  let content = '';
  let finished = false;
  let reason: unknown;
  await read(response, MAX_STREAM_BYTES, (text) => {
    const lines = (pending + text).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') {
        finished = true;
        return true;
      }
      const event = json(data) as {
        error?: unknown;
        choices?: Array<{ delta?: { content?: unknown }; finish_reason?: unknown }>;
      } | null;
      if (event?.error) throw new AiError('bad-reply');
      const choice = event?.choices?.[0];
      if (typeof choice?.delta?.content === 'string') content += choice.delta.content;
      if (content.length > MAX_REPLY_BYTES) throw new AiError('too-large');
      if (choice?.finish_reason) {
        finished = true;
        reason = choice.finish_reason;
      }
    }
  });
  if (!finished) throw new AiError('bad-reply');
  return { choices: [{ message: { content }, finish_reason: reason }] };
}

async function readReply(response: Response): Promise<unknown> {
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    return readStream(response);
  }
  let text = '';
  await read(response, MAX_REPLY_BYTES, (piece) => {
    text += piece;
  });
  return json(text);
}

function statusProblem(response: Response): AiProblem | undefined {
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    return 'redirect';
  }
  if (response.status === 401) return 'unauthorized';
  if (response.status === 403) return 'forbidden-origin';
  return response.ok ? undefined : 'bad-reply';
}

export function createLocalClient(deps: LocalDeps) {
  const now = deps.now ?? Date.now;
  const listings = new Map<string, Listing>();
  /** Server and model pairs that reject `reasoning_effort`. */
  const plain = new Set<string>();

  async function call(
    config: AiSettings,
    path: string,
    body: unknown,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<unknown> {
    const address = config.server === 'off' ? undefined : parseLocalUrl(config.url);
    if (!address) throw new AiError('off');
    // Removing all-sites access also takes localhost away, so ask every time.
    if (!(await deps.api.permissions.contains({ origins: [address.origin] }))) {
      throw new AiError('reconnect');
    }
    if (signal?.aborted) throw new AiError('cancelled');
    const abort = new AbortController();
    const cancel = () => abort.abort();
    signal?.addEventListener('abort', cancel);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, timeoutMs);
    try {
      const url = path.startsWith('/api/') ? nativeRoot(address.base) : address.base;
      const response = await deps.fetch(`${url}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: abort.signal,
      });
      const problem = statusProblem(response);
      if (problem) throw new AiError(problem, response.status);
      return await readReply(response);
    } catch (e) {
      if (signal?.aborted) throw new AiError('cancelled');
      if (timedOut) throw new AiError('timeout');
      throw e instanceof AiError ? e : new AiError('unreachable');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  /**
   * The server's models, split into those that run here and those that run elsewhere. Ollama is
   * asked through its own API and fails closed; a custom address is asked too, in case it is one.
   */
  async function list(config: AiSettings, signal?: AbortSignal): Promise<Listing> {
    const timeout = deps.listTimeoutMs ?? LIST_TIMEOUT_MS;
    const ask = (path: string, body?: unknown) => call(config, path, body, timeout, signal);
    const reply = (await ask('/models')) as { data?: unknown } | null;
    if (!Array.isArray(reply?.data)) throw new AiError('bad-reply');
    const ids = reply.data
      .flatMap((m: unknown) => {
        const id = (m as { id?: unknown } | null)?.id;
        return typeof id === 'string' && id.length > 0 && id.length <= 200 ? [id] : [];
      })
      .slice(0, MAX_CHECKED);
    const remote = new Set(ids.filter(isCloudName));
    const local = new Set(ids.filter((id) => !remote.has(id)));

    let native: unknown[] | undefined;
    if (config.server !== 'lmstudio') {
      try {
        const tags = (await ask('/api/tags')) as { models?: unknown } | null;
        if (!Array.isArray(tags?.models)) throw new AiError('bad-reply');
        native = tags.models;
      } catch (e) {
        if (config.server === 'ollama' || signal?.aborted) throw e;
      }
    }
    if (native) {
      const drop = (id: string) => {
        if (local.delete(id)) remote.add(id);
      };
      for (const entry of native) {
        const { name, model } = (entry ?? {}) as { name?: string; model?: string };
        if (isRemoteEntry(entry)) for (const id of [name, model]) if (id) drop(id);
      }
      // Never ask about a cloud-named model: Ollama would forward the question.
      const asked = [...local];
      for (let i = 0; i < asked.length; i += SHOW_AT_ONCE) {
        await Promise.all(
          asked.slice(i, i + SHOW_AT_ONCE).map(async (id) => {
            try {
              if (isRemoteEntry(await ask('/api/show', { model: id }))) drop(id);
            } catch (e) {
              // Refused for one is refused for all: the person can put that right, so it is said.
              if (signal?.aborted || (e instanceof AiError && e.code === 'forbidden-origin'))
                throw e;
              // Cannot tell where it runs, so it is not offered.
              local.delete(id);
            }
          })
        );
      }
    }
    const listing = { at: now(), local, remote };
    listings.set(`${config.server} ${config.url}`, listing);
    return listing;
  }

  /** Refuses a model that runs elsewhere, or that the server does not have. */
  async function verify(config: AiSettings, signal?: AbortSignal): Promise<void> {
    if (isCloudName(config.model)) throw new AiError('cloud-model');
    let listing = listings.get(`${config.server} ${config.url}`);
    if (!listing || now() - listing.at >= LIST_MAX_AGE_MS || !listing.local.has(config.model)) {
      listing = await list(config, signal);
    }
    if (listing.remote.has(config.model)) throw new AiError('cloud-model');
    if (!listing.local.has(config.model)) throw new AiError('no-model');
  }

  return {
    async listModels(
      config: AiSettings,
      signal?: AbortSignal
    ): Promise<{ models: string[]; hidden: number }> {
      const { local, remote } = await list(config, signal);
      return { models: [...local].sort().slice(0, MAX_MODELS), hidden: remote.size };
    },

    async complete<T>(config: AiSettings, task: AiTask<T>, signal?: AbortSignal): Promise<T> {
      if (!config.model) throw new AiError('off');
      await verify(config, signal);
      const reply = await askWithoutThinking(
        (noThinking) =>
          call(
            config,
            '/chat/completions',
            // Streamed: headers come at once, so Chrome does not stop the worker on a slow answer.
            chatBody(config.model, task, { stream: true, noThinking }),
            deps.chatTimeoutMs ?? CHAT_TIMEOUT_MS,
            signal
          ),
        (e) => e instanceof AiError && e.status === 400,
        plain,
        `${config.server} ${config.url} ${config.model}`
      );
      const { content, cutOff } = answerOf(reply);
      const value = task.parse(parseReply(content));
      if (value === undefined) throw new AiError(cutOff ? 'thinking' : 'bad-reply');
      return value;
    },
  };
}
