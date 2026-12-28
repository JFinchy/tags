import type { Tab } from '../../platform/chrome-api';
import { getOrCreateSessionId } from '../../platform/session';
import { reopenTabs } from '../bulk/undo';
import { recordHistoryInTx } from '../history/store';
import { focusTab } from '../mru';
import { discardWhenCommitted } from '../snapshots/lazy';
import { openKeys, RESTORE_DEADLINE_MS } from '../snapshots/restore';
import { normalisedKey } from '../url-key';
import { WORKSPACE_LOCK } from '../workspaces/links';
import { daysSince } from './clock';
import type { DayDeps, WrapUpInput } from './end';
import { type DayLeft, type LeftTab, readLeft, writeLeft } from './left';

/** The next morning (`tags-lf75`): one line that offers the tabs of the last End of day. */
export interface MorningOffer {
  left: DayLeft;
  /** Those that are not open already. */
  tabs: LeftTab[];
  text: string;
}

type Deps = Omit<DayDeps, 'mru'>;
type Place = WrapUpInput['place'];
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

const missing = async (deps: Deps, left: DayLeft) => {
  const open = await openKeys(deps.api);
  return left.tabs.filter((t) => !deps.isPrivate(t.url) && !open.has(normalisedKey(t.url)));
};

export async function morningOffer(deps: Deps): Promise<MorningOffer | undefined> {
  await deps.sites.ready();
  const left = await readLeft(deps.db);
  if (!left) return undefined;
  const days = daysSince(left.at, deps.now());
  // The same evening it is not offered: that is what Undo is for.
  if (days < 1) return undefined;
  const tabs = await missing(deps, left);
  if (!left.note && tabs.length === 0) return undefined;
  const day = new Date(left.at).toLocaleDateString('en-US', {
    ...(days < 7 ? { weekday: 'long' } : { month: 'long', day: 'numeric' }),
  });
  const text = left.note
    ? `You left off at: “${left.note}”`
    : days === 1
      ? 'Yesterday’s tabs are saved.'
      : `Your tabs from ${day} are saved.`;
  return { left, tabs, text };
}

/** Opens the tabs again. All but the one the person was on stay suspended until clicked. */
export function bringBack(deps: Deps, place: Place): Promise<string> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const { api, db } = deps;
    const left = await readLeft(db);
    const tabs = left ? await missing(deps, left) : [];
    if (!left || tabs.length === 0) return 'Those tabs are open already.';
    const sessionId = await getOrCreateSessionId(api);
    const { created, failed } = await reopenTabs(api, tabs, left.sessionId === sessionId);
    if (created.length === 0) return 'Those tabs could not be opened. They are under Saved.';
    const first = created.find((c) => (c.closed as LeftTab).current) ?? created[0];
    if (first) await focusTab(api, first.tab.id).catch(() => undefined);
    const now = new Map((await api.tabs.query({})).map((t) => [t.id, t]));
    const quiet = created.filter((c) => c !== first && now.get(c.tab.id)?.active !== true);
    const settled = await discardWhenCommitted(
      api,
      quiet.map((c) => c.tab),
      { deadlineAt: Date.now() + RESTORE_DEADLINE_MS }
    );
    // Chrome gives a suspended tab another id.
    const live = new Map<(typeof created)[number], Tab>(
      quiet.map((c, i) => [c, settled[i]?.tab ?? c.tab])
    );
    // What did not open is offered again.
    const after = failed.length > 0 ? { ...left, tabs: failed } : undefined;
    const said = `Opened ${count(created.length, 'tab')}.`;
    await answer(deps, place, said.slice(0, -1), left, after, [
      ...created.map((c, i) => ({
        id: `o-${i}`,
        payload: {
          action: 'opened',
          ...c.closed,
          tabId: (live.get(c) ?? c.tab).id,
          sessionId,
        },
      })),
    ]);
    const rest =
      created.length > 1 ? ' All but the first stay suspended until you click them.' : '';
    const lost = failed.length > 0 ? ` ${count(failed.length, 'tab')} could not be opened.` : '';
    return `${said}${rest}${lost}`;
  });
}

/** Opens nothing and stops offering it. The pages stay saved. */
export function startFresh(deps: Deps, place: Place): Promise<string> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const left = await readLeft(deps.db);
    if (!left) return 'Starting fresh.';
    await answer(deps, place, 'Started fresh', left, undefined, []);
    const n = left.tabs.filter((t) => !deps.isPrivate(t.url)).length;
    const from = daysSince(left.at, deps.now()) === 1 ? ' from yesterday' : '';
    return n > 0
      ? `Starting fresh. ${count(n, 'page')}${from} ${n === 1 ? 'stays' : 'stay'} saved.`
      : 'Starting fresh.';
  });
}

async function answer(
  { db, now, isPrivate }: Deps,
  place: Place,
  label: string,
  before: DayLeft,
  after: DayLeft | undefined,
  opened: Array<{ id: string; payload: { url: string } & Record<string, unknown> }>
): Promise<void> {
  const clean = { ...before, tabs: before.tabs.filter((t) => !isPrivate(t.url)) };
  await db.transaction('rw', db.history, db.meta, async () => {
    await recordHistoryInTx(db, {
      kind: 'day.change',
      label,
      place,
      at: now(),
      urls: [...clean.tabs, ...opened.map((o) => o.payload)].map((t) => t.url),
      isPrivate,
      parts: [
        ...opened,
        { id: 'left', payload: { action: 'left', before: clean, ...(after ? { after } : {}) } },
      ],
    });
    await writeLeft(db, after);
  });
}
