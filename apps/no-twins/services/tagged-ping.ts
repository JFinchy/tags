/**
 * The one thing No Twins tells the Tagged extension (reset proposal §7.10): whether it is installed
 * and whether it is handling duplicate tabs, so Tagged can stand down instead of fighting it.
 *
 * Deliberately tiny: a message that is not exactly `{ type: 'tagged-ping' }` gets no answer at all
 * (`undefined`, so the listener does not claim the message), and answering changes nothing: no
 * storage write, no tab access, no state. Settings and data stay out of the reply.
 */
export const TAGGED_PING_TYPE = 'tagged-ping';

export interface TaggedPingReply {
  app: 'no-twins';
  version: string;
  dedupeEnabled: boolean;
}

export function answerTaggedPing(
  message: unknown,
  state: () => Promise<{ version: string; dedupeEnabled: boolean }>
): Promise<TaggedPingReply> | undefined {
  if (
    typeof message !== 'object' ||
    message === null ||
    Array.isArray(message) ||
    (message as { type?: unknown }).type !== TAGGED_PING_TYPE ||
    Object.keys(message).length !== 1
  ) {
    return undefined;
  }
  return state().then(({ version, dedupeEnabled }) => ({
    app: 'no-twins',
    version,
    dedupeEnabled,
  }));
}
