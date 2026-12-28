import { fold } from '../tags/names';
import type { Workspace } from './types';

/**
 * Tags that only hold one project together (`tags-ymcc`): it is the project's one tag, and no other
 * workspace names it. They get no number key by themselves, or every project would take one.
 */
export function projectTags(workspaces: readonly Workspace[]): Set<string> {
  const uses = new Map<string, number>();
  for (const w of workspaces) {
    for (const t of new Set([...w.include, ...w.exclude].map(fold))) {
      uses.set(t, (uses.get(t) ?? 0) + 1);
    }
  }
  return new Set(
    workspaces
      .filter((w) => w.kinds && w.include.length === 1)
      .map((w) => fold(w.include[0] as string))
      .filter((t) => uses.get(t) === 1)
  );
}
