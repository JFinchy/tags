/** The real `ModelHost`: the one offscreen document, asked by runtime message. */
import type { OffscreenManager } from '../performance/offscreen';
import { OFFSCREEN_TARGET, type OffscreenReply, type OffscreenRequest } from './model';
import type { ModelHost } from './service';

type Op = 'download' | 'cancel' | 'remove' | 'probe' | 'unload';

export function createOffscreenHost(
  offscreen: Pick<OffscreenManager, 'ensure' | 'release' | 'wanted'>,
  send: (message: OffscreenRequest) => Promise<unknown>
): ModelHost {
  async function call(message: OffscreenRequest): Promise<Extract<OffscreenReply, { ok: true }>> {
    await offscreen.ensure('WORKERS');
    const reply = (await send(message)) as OffscreenReply | undefined;
    if (!reply?.ok) throw new Error(reply?.error ?? 'the model page did not answer');
    return reply;
  }
  const op = (name: Op) => call({ target: OFFSCREEN_TARGET, op: name });
  let embedding = 0;
  const holds = async () => (await offscreen.wanted()).includes('WORKERS');
  /** Sent to the document there is, never creating one. */
  const ask = (name: Op) =>
    send({ target: OFFSCREEN_TARGET, op: name }).then(
      (reply) => reply as OffscreenReply | undefined,
      () => undefined
    );
  return {
    download: async () => void (await op('download')),
    cancel: async () => void (await op('cancel')),
    remove: async () => void (await op('remove')),
    isDownloading: async () => (await holds()) && (await op('probe')).downloading === true,
    async embed(texts) {
      embedding += 1;
      try {
        const reply = await call({ target: OFFSCREEN_TARGET, op: 'embed', texts });
        return (reply.vectors ?? []).map((v) => Float32Array.from(v));
      } finally {
        embedding -= 1;
      }
    },
    /** Never under a download or an embed. The document stays if the battery check wants it. */
    async release() {
      if (embedding > 0 || !(await holds())) return;
      const probe = await ask('probe');
      if ((probe?.ok && probe.downloading) || embedding > 0) return;
      await ask('unload');
      if (embedding > 0) return;
      await offscreen.release('WORKERS');
    },
  };
}
