import { afterEach, describe, expect, it, vi } from 'vitest';

/** The runtime's configuration is what keeps the model on this device: pinned here. */

const env = {
  backends: { onnx: { wasm: {} as Record<string, unknown> } },
} as Record<string, never> & {
  backends: { onnx: { wasm: Record<string, unknown> } };
  [key: string]: unknown;
};
const pipeline = vi.fn(async () => async (texts: string[]) => ({
  tolist: () => texts.map(() => [1, 0]),
}));
vi.mock('@huggingface/transformers', () => ({ env, pipeline }));
const files = new Map([['config.json', new Uint8Array([1])]]);
vi.mock('../domain/search/download', () => ({
  loadModel: async () => files,
  removeModel: async () => undefined,
  downloadModel: async () => undefined,
}));

afterEach(() => vi.unstubAllGlobals());

describe('the offscreen model host', () => {
  it('runs from the package and the verified cache, with no remote or blob code', async () => {
    vi.stubGlobal('chrome', {
      runtime: { getURL: (p: string) => `chrome-extension://me/${p}`, sendMessage: vi.fn() },
    });
    vi.stubGlobal('caches', { open: async () => ({}) });
    const { handle } = await import('./host');
    const reply = await handle({ target: 'tagged-offscreen', op: 'embed', texts: ['hi'] });
    expect(reply).toEqual({ ok: true, vectors: [[1, 0]] });
    expect(env.backends.onnx.wasm).toMatchObject({
      numThreads: 1,
      wasmPaths: {
        mjs: 'chrome-extension://me/ort/ort-wasm-simd-threaded.mjs',
        wasm: 'chrome-extension://me/ort/ort-wasm-simd-threaded.wasm',
      },
    });
    expect(env).toMatchObject({
      useWasmCache: false,
      useBrowserCache: false,
      allowRemoteModels: false,
    });
    await expect((env.fetch as () => Promise<unknown>)()).rejects.toThrow(/never fetches/);
    const cache = env.customCache as { match(n: string): Promise<Response | undefined> };
    expect(await cache.match('/models/tagged/config.json')).toBeInstanceOf(Response);
    expect(await cache.match('/models/tagged/other.json')).toBeUndefined();
    expect(pipeline).toHaveBeenCalledWith('feature-extraction', 'tagged', {
      dtype: 'q8',
      device: 'wasm',
    });
    // `unload` frees the model: the next embed builds it again.
    expect(await handle({ target: 'tagged-offscreen', op: 'unload' })).toEqual({ ok: true });
    await handle({ target: 'tagged-offscreen', op: 'embed', texts: ['hi'] });
    expect(pipeline).toHaveBeenCalledTimes(2);
  });
});
