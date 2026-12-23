import type { PerformanceSettings } from '../settings';
import { isStashableUrl } from '../stash/stash';
import { suspendTabs } from '../suspend';
import { gatherCandidates, type PerformanceDeps } from './candidates';
import { isDiscarded, splitViewIdOf } from './memory-policy';
import { muteTabs, pruneClaims, unmuteClaimed } from './mute';

/**
 * What low power does to the tabs while it is on (§7.14, the part that needs no extra access):
 *  - SUSPEND background tabs idle longer than `suspendIdleMin`, with the same exemptions as the
 *    memory candidates (pinned, audible, the active tab, both panes of an active split, private
 *    and keep-loaded sites, already suspended, not http(s), a pending close);
 *  - MUTE the other background tabs, so a page that starts making noise later is silent. The
 *    active tab and keep-loaded sites are skipped, so the music you are listening to keeps
 *    playing. Tagged remembers which tabs IT muted (`mute.ts`) and unmutes only those at the end.
 *
 * Both are idempotent: every check re-applies them to whatever is new. Neither closes a tab.
 * Shelf's 4x scaling and Tagged's own deferrable work are gated elsewhere (`shelf-scale.ts`,
 * `isLowPower` in the worker wiring).
 */

export interface LowPowerResult {
  suspended: number;
  muted: number;
}

export async function lightenBackground(
  deps: PerformanceDeps,
  settings: PerformanceSettings
): Promise<LowPowerResult> {
  const { api } = deps;
  const minIdleMs = settings.lowPower.suspendIdleMin * 60_000;
  const gathered = await gatherCandidates(deps);
  const due = gathered.candidates.filter((c) => c.idleMs >= minIdleMs).map((c) => c.tab.id);
  const suspended = await suspendTabs(api, due, {
    ...(deps.onReplaced ? { onReplaced: deps.onReplaced } : {}),
  });

  // Mute what is left (a suspended tab makes no sound). Read the tabs again: the discards changed ids.
  const tabs = await api.tabs.query({});
  await pruneClaims(api, new Set(tabs.map((t) => t.id)));
  const toMute = tabs.filter((t) => {
    if (t.active || isDiscarded(t) || t.incognito === true) return false;
    if (!isStashableUrl(t.url)) return false;
    const split = splitViewIdOf(t);
    if (split !== undefined && gathered.split.has(split)) return false;
    return deps.sites.resolve(t.url ?? '').fields.memory !== 'keep-loaded';
  });
  const muted = await muteTabs(api, toMute);
  return { suspended: suspended.suspended.length, muted };
}

/** Low power ended: give back the sound Tagged took, and only that. */
export function endLowPower(deps: Pick<PerformanceDeps, 'api'>): Promise<number> {
  return unmuteClaimed(deps.api);
}
