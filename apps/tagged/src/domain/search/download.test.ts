import { describe, expect, it } from 'vitest';
import { downloadModel, loadModel, type ModelCache, removeModel, sha256Hex } from './download';
import { MODEL_FILES, MODEL_REVISION, type ModelFile, modelFileUrl } from './model';

function memoryCache() {
  const store = new Map<string, Uint8Array>();
  const cache: ModelCache = {
    match: async (url) => {
      const hit = store.get(url);
      return hit ? new Response(hit.slice()) : undefined;
    },
    put: async (url, response) => void store.set(url, new Uint8Array(await response.arrayBuffer())),
    delete: async (url) => store.delete(url),
  };
  return { cache, store };
}

const content = (s: string) => new TextEncoder().encode(s);
async function file(path: string, body: string): Promise<ModelFile> {
  return { path, bytes: content(body).length, sha256: await sha256Hex(content(body)) };
}

function server(bodies: Record<string, string>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const path = Object.keys(bodies).find((p) => url.endsWith(`/${p}`));
    return path ? new Response(bodies[path]) : new Response('no', { status: 404 });
  };
  return { fetch, calls };
}

const signal = () => new AbortController().signal;

describe('the pinned model download (§7.16 rule 11)', () => {
  it('pins a revision, an exact size and a SHA-256 for every file', () => {
    expect(MODEL_REVISION).toMatch(/^[0-9a-f]{40}$/);
    for (const f of MODEL_FILES) {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(modelFileUrl(f.path)).toContain(`https://huggingface.co/`);
      expect(modelFileUrl(f.path)).toContain(MODEL_REVISION);
    }
  });

  it('downloads, verifies, caches and reports progress, sending no credentials', async () => {
    const { cache } = memoryCache();
    const files = [await file('a.json', 'aaaa'), await file('b.onnx', 'bbbbbbbb')];
    const s = server({ 'a.json': 'aaaa', 'b.onnx': 'bbbbbbbb' });
    const seen: number[] = [];
    await downloadModel({ cache, fetch: s.fetch, files }, signal(), (n, total) => {
      expect(total).toBe(12);
      seen.push(n);
    });
    expect(seen.at(-1)).toBe(12);
    expect([...(await loadModel(cache, files)).keys()]).toEqual(['a.json', 'b.onnx']);
    expect(s.calls.map((c) => c.url)).toEqual(files.map((f) => modelFileUrl(f.path)));
    expect(s.calls[0]?.init).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    // Already verified files are not fetched again.
    await downloadModel({ cache, fetch: s.fetch, files }, signal(), () => undefined);
    expect(s.calls).toHaveLength(2);
  });

  it('never caches or loads a file whose hash differs', async () => {
    const { cache, store } = memoryCache();
    const files = [await file('a.json', 'good')];
    const s = server({ 'a.json': 'evil' });
    await expect(
      downloadModel({ cache, fetch: s.fetch, files }, signal(), () => undefined)
    ).rejects.toThrow(/checksum mismatch/);
    expect(store.size).toBe(0);
    await expect(loadModel(cache, files)).rejects.toThrow(/missing or damaged/);
  });

  it('checks again on every read: a damaged cached file is deleted, not loaded', async () => {
    const { cache, store } = memoryCache();
    const files = [await file('a.json', 'good')];
    store.set(modelFileUrl('a.json'), content('evil'));
    await expect(loadModel(cache, files)).rejects.toThrow(/missing or damaged/);
    expect(store.size).toBe(0);
  });

  it.each([
    ['longer than pinned', 'aaaaa', /unexpected size/],
    ['cut short', 'aa', /incomplete/],
  ])('rejects a file %s', async (_name, body, error) => {
    const { cache, store } = memoryCache();
    const files = [await file('a.json', 'aaaa')];
    const s = server({ 'a.json': body });
    await expect(
      downloadModel({ cache, fetch: s.fetch, files }, signal(), () => undefined)
    ).rejects.toThrow(error);
    expect(store.size).toBe(0);
  });

  it('fails on an HTTP error, and a cancel saves nothing', async () => {
    const { cache, store } = memoryCache();
    const files = [await file('a.json', 'aaaa')];
    await expect(
      downloadModel({ cache, fetch: server({}).fetch, files }, signal(), () => undefined)
    ).rejects.toThrow(/HTTP 404/);
    const abort = new AbortController();
    await expect(
      downloadModel({ cache, fetch: server({ 'a.json': 'aaaa' }).fetch, files }, abort.signal, () =>
        abort.abort()
      )
    ).rejects.toThrow();
    expect(store.size).toBe(0);
  });

  it('removes every cached file', async () => {
    const { cache, store } = memoryCache();
    const files = [await file('a.json', 'aaaa')];
    await downloadModel(
      { cache, fetch: server({ 'a.json': 'aaaa' }).fetch, files },
      signal(),
      () => undefined
    );
    await removeModel(cache, files);
    expect(store.size).toBe(0);
  });
});
