/**
 * The offscreen side: holds the model. Loaded only when the worker asks (a dynamic import), so the
 * battery-only document never pulls in the runtime. Everything runs from the package: the WASM
 * runtime is bundled, the model comes from the verified cache, and no script is fetched or built.
 */
import { env, pipeline } from '@huggingface/transformers';
import { downloadModel, loadModel, removeModel } from '../domain/search/download';
import {
  MODEL_CACHE,
  MODEL_MESSAGE_TYPE,
  type ModelStatus,
  type OffscreenReply,
  type OffscreenRequest,
} from '../domain/search/model';
import { MODEL_TOTAL } from '../domain/search/settings';

type Extractor = ((
  texts: string[],
  options: { pooling: 'mean'; normalize: true; truncation: true }
) => Promise<{ tolist(): number[][] }>) & { dispose?: () => Promise<void> };

let extractor: Promise<Extractor> | undefined;
let downloading: AbortController | undefined;

const openCache = () => caches.open(MODEL_CACHE);

async function createExtractor(): Promise<Extractor> {
  const files = await loadModel(await openCache());
  const wasm = env.backends.onnx.wasm;
  if (!wasm) throw new Error('no WASM backend');
  wasm.wasmPaths = {
    mjs: chrome.runtime.getURL('ort/ort-wasm-simd-threaded.mjs'),
    wasm: chrome.runtime.getURL('ort/ort-wasm-simd-threaded.wasm'),
  };
  wasm.numThreads = 1;
  env.useWasmCache = false;
  env.useBrowserCache = false;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = '/models/';
  env.useCustomCache = true;
  env.customCache = {
    match: async (name: string) => {
      for (const [path, bytes] of files) if (name.endsWith(`/${path}`)) return new Response(bytes);
      return undefined;
    },
    put: async () => undefined,
  };
  // The library may only read from our own package: the model is served by the cache above.
  env.fetch = () => Promise.reject(new Error('the search model never fetches'));
  return (await pipeline('feature-extraction', 'tagged', {
    dtype: 'q8',
    device: 'wasm',
  })) as unknown as Extractor;
}

function report(status: ModelStatus): void {
  chrome.runtime.sendMessage({ type: MODEL_MESSAGE_TYPE, ...status }).catch(() => undefined);
}

async function download(signal: AbortSignal): Promise<void> {
  let sent = 0;
  try {
    await downloadModel(
      { cache: await openCache(), fetch: (url, init) => fetch(url, init) },
      signal,
      (received, total) => {
        if (received - sent < total / 100) return;
        sent = received;
        report({ state: 'downloading', received, total });
      }
    );
    report({ state: 'ready', received: MODEL_TOTAL, total: MODEL_TOTAL });
  } catch (e) {
    if (signal.aborted) return;
    const error = e instanceof Error ? e.message : String(e);
    report({ state: 'failed', received: 0, total: MODEL_TOTAL, error });
  }
}

export async function handle(message: OffscreenRequest): Promise<OffscreenReply> {
  try {
    switch (message.op) {
      case 'download':
        if (!downloading) {
          const own = new AbortController();
          downloading = own;
          void download(own.signal).finally(() => {
            if (downloading === own) downloading = undefined;
          });
        }
        return { ok: true };
      case 'cancel':
        downloading?.abort();
        downloading = undefined;
        return { ok: true };
      case 'remove':
        downloading?.abort();
        downloading = undefined;
        extractor = undefined;
        await removeModel(await openCache());
        return { ok: true };
      case 'unload': {
        const held = extractor;
        extractor = undefined;
        const run = await held?.catch(() => undefined);
        await run?.dispose?.();
        return { ok: true };
      }
      case 'probe':
        return { ok: true, downloading: downloading !== undefined };
      case 'embed': {
        extractor ??= createExtractor().catch((e) => {
          extractor = undefined;
          throw e;
        });
        const run = await extractor;
        const out = await run(message.texts, {
          pooling: 'mean',
          normalize: true,
          truncation: true,
        });
        return { ok: true, vectors: out.tolist() };
      }
      default:
        return { ok: false, error: 'unknown-op' };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
