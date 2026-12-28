import type { PresentingState } from '../../../domain/visibility/filter';

export type Choice = { on: true; mode: 'only' | 'except'; keepId?: string; hideIds?: string[] };

/** What was chosen last, for starting again the same way. Nothing before the first time. */
export function lastChoice(was: PresentingState | undefined): Choice | undefined {
  if (was?.mode === 'only' && was.keepId) return { on: true, mode: 'only', keepId: was.keepId };
  if (was?.mode === 'except' && was.hideIds.length)
    return { on: true, mode: 'except', hideIds: was.hideIds };
  return undefined;
}
