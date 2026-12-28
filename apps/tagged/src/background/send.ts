import { PRIVATE_WINDOW_MESSAGE } from '../platform/chrome-api';
import type { MessageMap, MessageOp, MessageRequest, MessageResponse } from './messages';

/**
 * The one thing a screen needs from the worker's code. On its own, with types only: importing it
 * from `messages.ts` put the whole worker in every page, the dialog included.
 */
export const MESSAGE_TYPE = 'tagged';

export async function sendMessage<K extends MessageOp>(
  send: (message: unknown) => Promise<unknown>,
  op: K,
  args: MessageMap[K]['args']
): Promise<MessageMap[K]['result']> {
  const reply = (await send({ type: MESSAGE_TYPE, op, args } satisfies MessageRequest<K>)) as
    | MessageResponse<K>
    | undefined;
  if (reply && !reply.ok && reply.error === 'private-window') {
    throw new Error(PRIVATE_WINDOW_MESSAGE);
  }
  if (reply && !reply.ok && reply.error === 'presenting') {
    throw new Error('Not shown while you present.');
  }
  if (!reply?.ok) throw new Error(`Tagged message ${op} failed: ${reply?.error ?? 'no reply'}`);
  return reply.value;
}
