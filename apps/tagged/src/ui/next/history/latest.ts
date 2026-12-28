import type { MessageMap } from '../../../background/messages';
import type { PaletteTransport } from '../../runtime-client';

export type Step = MessageMap['history.list']['result']['entries'][number];
type Outcome = MessageMap['history.undo']['result'];

/** What to say about one step: why something was left alone is always said. */
export function describeStep(step: Step, back: boolean, r: Outcome): string {
  const why = [...new Set(r.notes)].join(' ');
  if (r.ok) return `${back ? 'Undone' : 'Done again'}: ${step.label}${why ? `. ${why}` : ''}`;
  const verb = back ? 'undone' : 'done again';
  const how = r.status === 'partial' ? `Only partly ${verb}` : `Not ${verb}`;
  return `${how}: ${step.label}${why ? `. ${why}` : ''}`;
}

export async function flipStep(
  transport: PaletteTransport,
  step: Step,
  back: boolean
): Promise<string> {
  const r = await transport.send(back ? 'history.undo' : 'history.redo', { id: step.id });
  return describeStep(step, back, r);
}

/** ⌘Z: the newest step not undone yet. ⌘⇧Z: the one undone last. */
export async function flipLatest(transport: PaletteTransport, back: boolean): Promise<string> {
  const { entries } = await transport.send('history.list', { limit: 200 });
  const step = back
    ? entries.find((e) => e.status !== 'undone' && !e.gone)
    : entries
        .filter((e) => e.status === 'undone' && !e.gone)
        .sort((a, b) => (b.undoneAt ?? 0) - (a.undoneAt ?? 0))[0];
  if (!step) return back ? 'Nothing left to undo.' : 'Nothing to put back.';
  return flipStep(transport, step, back);
}
