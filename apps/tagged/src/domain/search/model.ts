/**
 * The pinned search model (§7.16 rule 11: the download is data, not code) and the messages between
 * the worker and the offscreen page that holds it. No imports: both sides load this.
 */
export const MODEL_REPO = 'Xenova/all-MiniLM-L6-v2';
export const MODEL_REVISION = '751bff37182d3f1213fa05d7196b954e230abad9';
/** Stored with every vector: a different model or revision means re-embedding. */
export const MODEL_ID = `${MODEL_REPO}@${MODEL_REVISION.slice(0, 8)}:q8`;
export const MODEL_CACHE = 'tagged-model';

export interface ModelFile {
  path: string;
  bytes: number;
  sha256: string;
}

export const MODEL_FILES: readonly ModelFile[] = [
  {
    path: 'config.json',
    bytes: 650,
    sha256: '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
  },
  {
    path: 'tokenizer.json',
    bytes: 711661,
    sha256: 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  },
  {
    path: 'tokenizer_config.json',
    bytes: 366,
    sha256: '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
  },
  {
    path: 'onnx/model_quantized.onnx',
    bytes: 22972370,
    sha256: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
  },
];

export const modelFileUrl = (path: string) =>
  `https://huggingface.co/${MODEL_REPO}/resolve/${MODEL_REVISION}/${path}`;

export type ModelState = 'absent' | 'downloading' | 'ready' | 'failed';

export interface ModelStatus {
  state: ModelState;
  received: number;
  total: number;
  error?: string;
}

/** `target` of a worker → offscreen message, and `type` of the page's progress reports. */
export const OFFSCREEN_TARGET = 'tagged-offscreen';
export const MODEL_MESSAGE_TYPE = 'tagged-model';

export type OffscreenRequest =
  | { target: typeof OFFSCREEN_TARGET; op: 'download' | 'cancel' | 'remove' | 'probe' | 'unload' }
  | { target: typeof OFFSCREEN_TARGET; op: 'embed'; texts: string[] }
  | { target: typeof OFFSCREEN_TARGET; op: 'battery-report' };

export type OffscreenReply =
  | { ok: true; vectors?: number[][]; downloading?: boolean }
  | { ok: false; error: string };
