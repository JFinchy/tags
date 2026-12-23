import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { STASH_LOCK } from '../../platform/locks';
import { getOrCreateSessionId } from '../../platform/session';
import { partnerOf } from '../layouts/panes';
import { type MemorySettings, workCollapseOptions } from '../settings';
import { isTaggedUrl } from '../shelf/evaluate';
import { shelfMode } from '../shelf/sweep';
import { ensureSafetySnapshot } from '../snapshots/store';
import { ensureShelfFolder } from '../stash/folder';
import { type FolderState, loadFolderState, stashOne } from '../stash/stash';
import { suspendTabs } from '../suspend';
import {
  exemptionContext,
  gatherCandidates,
  neverShelve,
  type PerformanceDeps,
} from './candidates';
import { EMPTY_FLAGS, type FlagState, readFlagState, writeFlagState } from './flags';
import {
  activeSplitIds,
  type Candidate,
  candidateExemption,
  MEMORY_STEP,
  type MemoryInfo,
  memoryPressure,
  type Pick,
  type PickReason,
  pickCandidates,
  type WindowLoad,
  windowsOverBudget,
} from './memory-policy';

/**
 * The memory and tab-load policy, effectful half (§7.12): decide with the pure functions in
 * `memory-policy.ts`, then apply the chosen action.
 *
 *  - `flag` (the default): the picked tabs are flagged in `storage.session`; the tab strip does
 *    not change. Flags clear when their trigger clears; memory flags accumulate one step per check
 *    while the pressure lasts, budget flags are recomputed every check.
 *  - `suspend`: `suspendTabs` (`tabs.discard`).
 *  - `shelve-untagged`: UNTAGGED, ungrouped picks go through the existing Shelf close path
 *    (`stashOne` with `shelfMode`: close journal, bookmark first, verify, re-read, close, Shelf log
 *    entry so Undo works), after the same safety snapshot a sweep takes. Tagged and grouped picks
 *    are only ever flagged.
 *
 * NOTHING here closes a tab unless the action is `shelve-untagged`: that is the guard §7.12 and
 * §7.16 rule 8 name, and the tests mutate it.
 */

export interface MemoryOutcome {
  pressure: boolean;
  overBudget: WindowLoad[];
  /** Tabs flagged after this check. */
  flagged: number;
  suspended: number;
  shelved: number;
  /** Shelf close attempts that failed or were left open (the tab changed). */
  notShelved: number;
}

const idString = (id: number) => String(id);

function mergeReasons(into: FlagState['flags'], id: number, reasons: readonly PickReason[]) {
  const key = idString(id);
  into[key] = [...new Set([...(into[key] ?? []), ...reasons])];
}

/** Runs one memory/budget evaluation. `step` is 0 for a check that must not take a memory step. */
export async function applyMemoryPolicy(
  deps: PerformanceDeps,
  settings: MemorySettings,
  memory: MemoryInfo | undefined,
  options: { step?: number; allowClose?: boolean } = {}
): Promise<MemoryOutcome> {
  const { api } = deps;
  const step = options.step ?? MEMORY_STEP;
  const pressure = memoryPressure(memory, settings.freeThreshold);
  const gathered = await gatherCandidates(deps, {
    withTagged: settings.action === 'shelve-untagged',
  });
  const overBudget = windowsOverBudget(gathered.tabs, gathered.windows, settings.tabBudget);
  const previous = await readFlagState(api);
  const live = new Set(gathered.tabs.map((t) => t.id));
  const outcome: MemoryOutcome = {
    pressure,
    overBudget,
    flagged: 0,
    suspended: 0,
    shelved: 0,
    notShelved: 0,
  };

  // Nothing to relieve: every flag clears, and so does the "leave these alone" list.
  if (!pressure && overBudget.length === 0) {
    await writeFlagState(api, EMPTY_FLAGS);
    return outcome;
  }

  const dismissed = new Set(previous.dismissed.filter((id) => live.has(id)));
  const candidates = gathered.candidates.filter((c) => !dismissed.has(c.tab.id));
  const closable = (c: Candidate) => settings.action === 'shelve-untagged' && canShelve(c);
  const counts = settings.action === 'shelve-untagged' ? closable : () => true;

  const flags: FlagState['flags'] = {};
  // Memory flags persist while the pressure does, for tabs that are still fair game. The next
  // memory step starts after them (otherwise it would pick the same tabs again and never grow).
  const alreadyFlagged = new Set<number>();
  if (pressure) {
    const stillCandidates = new Set(candidates.map((c) => c.tab.id));
    for (const [id, reasons] of Object.entries(previous.flags)) {
      if (reasons.includes('memory') && stillCandidates.has(Number(id))) {
        mergeReasons(flags, Number(id), ['memory']);
        alreadyFlagged.add(Number(id));
      }
    }
  }
  const picks = mergePicks(
    pickCandidates(candidates, overBudget, false, 0, counts),
    pickCandidates(
      candidates.filter((c) => !alreadyFlagged.has(c.tab.id)),
      [],
      pressure,
      step,
      counts
    )
  );

  if (settings.action === 'flag') {
    for (const p of picks) mergeReasons(flags, p.tab.id, p.reasons);
  } else if (settings.action === 'suspend') {
    const result = await suspendTabs(
      api,
      picks.map((p) => p.tab.id),
      { ...(deps.onReplaced ? { onReplaced: deps.onReplaced } : {}) }
    );
    outcome.suspended = result.suspended.length;
  } else {
    // Right after a browser start nothing is closed (§7.16 rule 3): the picks are only flagged.
    const toClose =
      options.allowClose === false ? [] : picks.filter((p) => closable(candidateOf(candidates, p)));
    for (const p of picks) {
      if (!toClose.includes(p)) mergeReasons(flags, p.tab.id, p.reasons);
    }
    const r = await shelveUntagged(deps, toClose);
    outcome.shelved = r.shelved;
    outcome.notShelved = r.notShelved;
  }

  outcome.flagged = Object.keys(flags).length;
  await writeFlagState(api, { flags, dismissed: [...dismissed] });
  return outcome;
}

function mergePicks(a: readonly Pick[], b: readonly Pick[]): Pick[] {
  const out = new Map<number, Pick>();
  for (const p of [...a, ...b]) {
    const existing = out.get(p.tab.id);
    if (existing) existing.reasons = [...new Set([...existing.reasons, ...p.reasons])];
    else out.set(p.tab.id, { tab: p.tab, reasons: [...p.reasons] });
  }
  return [...out.values()];
}

const candidateOf = (candidates: readonly Candidate[], pick: Pick): Candidate =>
  candidates.find((c) => c.tab.id === pick.tab.id) as Candidate;

/** A tab the shelve-untagged action may close: untagged, ungrouped and not “never shelve”. */
export function canShelve(c: Candidate): boolean {
  return (
    !c.tagged &&
    !c.neverShelve &&
    (c.tab.groupId === undefined || c.tab.groupId === TAB_GROUP_ID_NONE)
  );
}

interface ShelveResult {
  shelved: number;
  notShelved: number;
}

/**
 * Closes the untagged picks through Shelf's own path, under the stash lock (so it never overlaps a
 * Shelf sweep or a stash). Every tab is re-read and re-checked just before its close.
 */
export async function shelveUntagged(
  deps: PerformanceDeps,
  picks: readonly Pick[]
): Promise<ShelveResult> {
  const result: ShelveResult = { shelved: 0, notShelved: 0 };
  if (picks.length === 0) return result;
  const { api, db, now } = deps;
  return deps.locks.request(STASH_LOCK, async () => {
    await deps.sites.ready();
    // The snapshot a sweep takes before it closes anything. Shelf's bookmark-first pipeline is the
    // real guarantee for each tab, so a snapshot that cannot be written is logged and the work goes on.
    const safety = await ensureSafetySnapshot(
      {
        api,
        db,
        locks: deps.locks,
        now,
        ...(deps.extensionOrigin === undefined ? {} : { extensionOrigin: deps.extensionOrigin }),
        isPrivate: (url) => deps.sites.isPrivateUrl(url),
        ready: () => deps.sites.ready(),
      },
      'before-shelf'
    );
    if (!safety.ok) console.error('[tagged] memory: no snapshot before shelving', safety.error);

    const sessionId = await getOrCreateSessionId(api);
    const mode = shelfMode(api, db, now, 'never');
    let folder: Promise<FolderState> | undefined;
    const getFolder = () => {
      folder ??= loadFolderState(api, db, ensureShelfFolder);
      return folder;
    };
    const pending = new Set((await db.pendingClose.toArray()).map((r) => r.key));
    const split = activeSplitIds(await api.tabs.query({}));
    // One settings read for the whole run of picks, not one per pick (review R2).
    const collapse = await workCollapseOptions(api);
    for (const pick of picks) {
      let fresh: Tab;
      try {
        fresh = await api.tabs.get(pick.tab.id);
      } catch {
        continue; // closed meanwhile
      }
      const exempt = candidateExemption(
        fresh,
        exemptionContext(deps, fresh, pending, sessionId, split)
      );
      const grouped = fresh.groupId !== undefined && fresh.groupId !== TAB_GROUP_ID_NONE;
      if (
        exempt ||
        grouped ||
        neverShelve(deps, fresh) ||
        (await splitHeld(deps, fresh, pending, sessionId, split)) ||
        fresh.url === undefined ||
        (await isTaggedUrl(db, fresh.url, collapse))
      ) {
        result.notShelved += 1;
        continue;
      }
      const outcome = await stashOne(
        api,
        db,
        fresh,
        fresh.url,
        now,
        async () => sessionId,
        getFolder,
        mode
      );
      if (outcome.kind === 'stashed') result.shelved += 1;
      else if (outcome.kind === 'alreadyClosed') continue;
      else {
        result.notShelved += 1;
        if (outcome.kind === 'failed' && outcome.fatal) break;
      }
    }
    return result;
  });
}

/** Whether `tab` is one pane of a split with an exemption on either side: then both stay (§7.15). */
async function splitHeld(
  deps: PerformanceDeps,
  tab: Tab,
  pending: ReadonlySet<string>,
  sessionId: string,
  split: ReadonlySet<number>
): Promise<boolean> {
  const partner = partnerOf(await deps.api.tabs.query({ windowId: tab.windowId }), tab);
  if (!partner) return false;
  const exempt = candidateExemption(
    partner,
    exemptionContext(deps, partner, pending, sessionId, split)
  );
  // An unloaded partner is not a protected one.
  return neverShelve(deps, partner) || (exempt !== undefined && exempt !== 'discarded');
}
