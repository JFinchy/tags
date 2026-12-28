import type { PresentingDone } from '../../../background/presenting';
import type { PresentingState } from '../../../domain/visibility/filter';
import { many } from '../Screen';

export type Choice = {
  on: true;
  mode: 'only' | 'except';
  keepId?: string;
  hideIds?: string[];
  away?: boolean;
};

/** What was chosen last, for starting again the same way. Nothing before the first time. */
export function lastChoice(was: PresentingState | undefined): Choice | undefined {
  const away = was?.away === undefined ? {} : { away: was.away };
  if (was?.mode === 'only' && was.keepId)
    return { on: true, mode: 'only', keepId: was.keepId, ...away };
  if (was?.mode === 'except' && was.hideIds.length)
    return { on: true, mode: 'except', hideIds: was.hideIds, ...away };
  return undefined;
}

/** What to say after a start or a stop. Nothing for a start that did all it should: the red mark does. */
export function whatHappened({ on, back = 0, refused = 0 }: PresentingDone): string {
  if (on) {
    if (refused < 0) return 'Presenting. Chrome’s tab strip still shows the hidden tabs.';
    return refused
      ? `Presenting. Chrome kept ${many(refused, 'tab')} in the tab strip that should be hidden.`
      : '';
  }
  return [
    'Stopped presenting.',
    back ? ` ${many(back, 'tab')} ${back === 1 ? 'is' : 'are'} back.` : '',
    refused ? ` ${many(refused, 'tab')} could not be opened yet. Tagged tries again later.` : '',
  ].join('');
}
