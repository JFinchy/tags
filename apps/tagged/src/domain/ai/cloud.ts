/**
 * Ollama can list and run models that live on ollama.com and forwards what it is sent there. Those
 * are never listed or called. Self-contained so `scripts/check-local-ai.mjs` filters the same way.
 *
 * Known by name (`gpt-oss:120b-cloud`, `kimi:cloud`) or by the `remote_host` / `remote_model`
 * fields of Ollama's `/api/tags` and `/api/show` (api/types.go: ListModelResponse, ShowResponse).
 */
const CLOUD_NAME = /[-:]cloud(:latest)?$/i;

export const isCloudName = (model: string): boolean => CLOUD_NAME.test(model.trim());

export function isRemoteEntry(entry: unknown): boolean {
  const e = entry as { remote_host?: unknown; remote_model?: unknown } | null;
  return !!(e?.remote_host || e?.remote_model);
}

/** Ollama's own API sits beside the OpenAI-compatible `/v1`. */
export const nativeRoot = (base: string): string => base.replace(/\/v1$/, '');
