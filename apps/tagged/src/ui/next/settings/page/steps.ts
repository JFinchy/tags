import type { PaletteTransport } from '../../../runtime-client';

/** The step a change made since `since` left in History, when it can be taken back. */
export async function latestStep(transport: PaletteTransport, since: number) {
  const { entries } = await transport.send('history.list', { limit: 1 });
  const step = entries[0];
  return step && step.at >= since && step.status === 'done' ? step.id : undefined;
}
