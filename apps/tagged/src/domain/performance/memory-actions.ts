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
import { type ProtectionCheck, readProtection, suspendTabs } from '../suspend';
import {
  exemptionContext,
  gatherCandidates,
  neverShelve,
  type PerformanceDeps,
  siteHolds,
} from './candidates';
import { EMPTY_FLAGS, type FlagState, readFlagState, writeFlagState } from './flags';
import {
  activeSplitIds,
  type Candidate,
  candidateExemption,
  freeFraction,
  MEMORY_STEP,
  type MemoryInfo,
  memoryPressure,
  type Pick,
  type PickReason,
  pickCandidates,
  type WindowLoad,
  windowsOverBudget,
} from './memory-policy';
import {
  clearMemorySteps,
  MEMORY_RECOVERY_MARGIN,
  nextMemoryStep,
  recordMemoryStep,
} from './memory-steps';

/**
 * The memory and tab-load policy, effectful half (§7.12): decide with the pure functions in
 * `memory-policy.ts`, then apply the chosen action.
 *
 *  - `flag` (the default): the picked tabs are flagged in `storage.session`; the tab strip does
 *    not change. Flags clear when their trigger clears; memory flags accumulate one step per check
 *    while the pressure lasts, budget flags are recomputed every check.
 *  - `suspend`: `suspendTabs` (`tabs.discard`), with the guards for calls and other activity.
 *
 * Suspending and shelving stop after steps that free nothing (`memory-steps.ts`).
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
  /** Memory steps are stopped: the last ones freed nothing that can be measured. */
  stalled: boolean;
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
  const pressure = memoryPressure(memory, settings.freeThreshold);
  const fraction = freeFraction(memory);
  const acts = settings.action !== 'flag';
  // Clear of the line, not just over it, is recovery: the next shortage starts afresh.
  const { freeThreshold } = settings;
  const recovered =
    freeThreshold === 'off' ||
    (fraction !== undefined && fraction >= freeThreshold + MEMORY_RECOVERY_MARGIN);
  if (recovered) await clearMemorySteps(api);
  let step = options.step ?? MEMORY_STEP;
  let stalled = false;
  if (pressure && acts && step > 0 && fraction !== undefined) {
    stalled = await nextMemoryStep(api, fraction);
    if (stalled) step = 0;
  }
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
    stalled,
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
      {
        automatic: true,
        now: deps.now,
        sites: deps.sites,
        hold: (t) => siteHolds(deps, t),
        ...(deps.onReplaced ? { onReplaced: deps.onReplaced } : {}),
      }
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

  // Only a step that did something for memory can be judged by the next reading.
  const stepped = pressure && acts && step > 0 && outcome.suspended + outcome.shelved > 0;
  if (stepped && fraction !== undefined) await recordMemoryStep(api, fraction);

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
    const mode = shelfMode(api, db, now, 'never', (_id, closed) => deps.onShelved?.(closed));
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
      const protect = await readProtection(api, now);
      const exempt = candidateExemption(
        fresh,
        exemptionContext(deps, fresh, pending, sessionId, split, protect)
      );
      const grouped = fresh.groupId !== undefined && fresh.groupId !== TAB_GROUP_ID_NONE;
      if (
        exempt ||
        grouped ||
        neverShelve(deps, fresh) ||
        (await splitHeld(deps, fresh, pending, sessionId, split, protect)) ||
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
  split: ReadonlySet<number>,
  protect: ProtectionCheck
): Promise<boolean> {
  const partner = partnerOf(await deps.api.tabs.query({ windowId: tab.windowId }), tab);
  if (!partner) return false;
  const exempt = candidateExemption(
    partner,
    exemptionContext(deps, partner, pending, sessionId, split, protect)
  );
  // An unloaded partner is not a protected one.
  return neverShelve(deps, partner) || (exempt !== undefined && exempt !== 'discarded');
}
