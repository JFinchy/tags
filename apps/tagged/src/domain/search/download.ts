/**
 * Downloads the pinned model files into Cache storage. A file is cached only after its SHA-256
 * matches, and is checked again every time it is read: a mismatch is never loaded. The only
 * network requests Meaning search makes are the `fetch` calls here.
 */
import { MODEL_FILES, type ModelFile, modelFileUrl } from './model';

export interface ModelCache {
  match(url: string): Promise<Response | undefined>;
  put(url: string, response: Response): Promise<void>;
  delete(url: string): Promise<boolean>;
}

export interface DownloadDeps {
  cache: ModelCache;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  files?: readonly ModelFile[];
}

export async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The cached bytes of `file`, or undefined. A cached file that no longer matches is deleted. */
export async function readVerified(
  cache: ModelCache,
  file: ModelFile
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const url = modelFileUrl(file.path);
  const hit = await cache.match(url);
  if (!hit) return undefined;
  const bytes = new Uint8Array(await hit.arrayBuffer());
  if (bytes.length === file.bytes && (await sha256Hex(bytes)) === file.sha256) return bytes;
  await cache.delete(url);
  return undefined;
}

/** Every file, verified. Throws if any is missing or does not match. */
export async function loadModel(
  cache: ModelCache,
  files: readonly ModelFile[] = MODEL_FILES
): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const file of files) {
    const bytes = await readVerified(cache, file);
    if (!bytes) throw new Error(`model file missing or damaged: ${file.path}`);
    out.set(file.path, bytes);
  }
  return out;
}

export async function removeModel(
  cache: ModelCache,
  files: readonly ModelFile[] = MODEL_FILES
): Promise<void> {
  for (const f of files) await cache.delete(modelFileUrl(f.path));
}

async function fetchFile(
  deps: DownloadDeps,
  file: ModelFile,
  signal: AbortSignal,
  onBytes: (n: number) => void
): Promise<Uint8Array<ArrayBuffer>> {
  const response = await deps.fetch(modelFileUrl(file.path), {
    signal,
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok || !response.body) throw new Error(`download failed (HTTP ${response.status})`);
  const bytes = new Uint8Array(file.bytes);
  let at = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    signal.throwIfAborted();
    if (done) break;
    if (at + value.length > file.bytes) throw new Error(`unexpected size: ${file.path}`);
    bytes.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  if (at !== file.bytes) throw new Error(`incomplete download: ${file.path}`);
  return bytes;
}

/** Downloads what is missing. Files already cached and verified are not fetched again. */
export async function downloadModel(
  deps: DownloadDeps,
  signal: AbortSignal,
  onProgress: (received: number, total: number) => void
): Promise<void> {
  const files = deps.files ?? MODEL_FILES;
  const total = files.reduce((n, f) => n + f.bytes, 0);
  let received = 0;
  const progress = (n: number) => {
    received += n;
    onProgress(received, total);
  };
  for (const file of files) {
    signal.throwIfAborted();
    if (await readVerified(deps.cache, file)) {
      progress(file.bytes);
      continue;
    }
    const bytes = await fetchFile(deps, file, signal, progress);
    if ((await sha256Hex(bytes)) !== file.sha256) {
      throw new Error(`checksum mismatch: ${file.path}. The file was not saved.`);
    }
    signal.throwIfAborted();
    await deps.cache.put(modelFileUrl(file.path), new Response(bytes));
  }
}
