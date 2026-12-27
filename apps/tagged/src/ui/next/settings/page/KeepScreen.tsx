import { useState } from 'react';
import { formatAge } from '../../../shelf-format';
import { Button } from '../../parts';
import { Line, many, SaidBar, Screen, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import { type Result, type ScreenProps, undoStep } from '../kit';
import { latestStep } from './steps';

type Item = Result<'tabs.list'>['open'][number];
export type Pile = 'save' | 'keep';

/** At most this many tabs in one message to the worker. */
export const BATCH = 100;
const DAY = 24 * 60 * 60_000;
/** Not used for this long is worth putting away, unless something says otherwise. */
export const OLD = 3 * DAY;

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !['the', 'and', 'for', 'about', 'keep'].includes(w));

/** Simple rules, the same every time: which pile a tab starts in, and why. */
export function sortTab(t: Item, now: number, matters: string): { to: Pile; why: string } {
  const text = `${t.title} ${t.site} ${t.tags.join(' ')}`.toLowerCase();
  const hit = words(matters).find((w) => text.includes(w));
  if (t.active) return { to: 'keep', why: 'You are on it' };
  if (t.pinned) return { to: 'keep', why: 'Pinned' };
  if (t.audible) return { to: 'keep', why: 'Playing sound' };
  if (hit) return { to: 'keep', why: `Matches “${hit}”` };
  if (t.duplicate) return { to: 'save', why: 'Open more than once' };
  const age = now - t.lastUsed;
  if (t.lastUsed > 0 && age > OLD) return { to: 'save', why: `Not used for ${formatAge(age)}` };
  return { to: 'keep', why: t.tags.length ? 'Has tags, and used lately' : 'Used lately' };
}

/** Sorts what is open into two piles; nothing closes until the button (`tags-5vwx`). */
export function KeepScreen({ transport, onBack, onScreen }: ScreenProps) {
  const state = useRun();
  const { value, failed, load } = useLoad(transport, 'tabs.list', ['tabs'], { filter: 'open' });
  const [now] = useState(Date.now);
  const [typed, setTyped] = useState('');
  const [matters, setMatters] = useState('');
  const [moved, setMoved] = useState<ReadonlyMap<number, Pile>>(new Map());

  const sorted = (value?.open ?? []).flatMap((t) => {
    if (t.tabId === undefined) return [];
    const rule = sortTab(t, now, matters);
    const own = moved.get(t.tabId);
    return [{ t, id: t.tabId, why: rule.why, to: own ?? rule.to }];
  });
  const save = sorted.filter((x) => x.to === 'save');
  const apply = () =>
    void state.run(async () => {
      const ids = save.map((x) => x.id);
      const undos: Array<ReturnType<typeof undoStep>> = [];
      const said: string[] = [];
      try {
        for (let i = 0; i < ids.length; i += BATCH) {
          const since = Date.now();
          const r = await transport.send('stash.tabs', {
            tabIds: ids.slice(i, i + BATCH),
            exact: true,
          });
          said.push(r.summary);
          if (r.stashed > 0) {
            undos.unshift(
              undoStep(transport, await latestStep(transport, since).catch(() => undefined))
            );
          }
        }
      } catch {
        said.push('The rest did not work, and stays open.');
      }
      setMoved(new Map());
      await load();
      const steps = undos.filter((u) => u !== undefined);
      return {
        text: said.join(' '),
        undo: steps.length
          ? async () => {
              const back: string[] = [];
              for (const step of steps) {
                const r = await step();
                back.push(typeof r === 'string' ? r : r.text);
              }
              await load();
              return [...new Set(back)].join(' ');
            }
          : undefined,
      };
    });

  const pile = (to: Pile, title: string, sub: string) => {
    const list = sorted.filter((x) => x.to === to);
    if (!list.length) return null;
    return (
      <section className="section" data-part="pile" aria-label={title}>
        <header>
          <h3>
            {title} {list.length}
          </h3>
          <span className="soft small">{sub}</span>
        </header>
        {list.map(({ t, id, why }) => (
          <Line key={id} title={t.title} detail={t.site ? `${t.site}. ${why}` : why} site={t.site}>
            <Button
              disabled={state.busy}
              aria-label={`${to === 'save' ? 'Keep' : 'Save and close'}: ${t.title}`}
              onClick={() => setMoved(new Map(moved).set(id, to === 'save' ? 'keep' : 'save'))}
            >
              {to === 'save' ? 'Keep' : 'Save and close'}
            </Button>
          </Line>
        ))}
      </section>
    );
  };

  return (
    <Screen title="What’s worth keeping?" onBack={onBack}>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          setMatters(typed);
          setMoved(new Map());
        }}
      >
        <input
          type="text"
          aria-label="What matters right now"
          placeholder="Tell it what matters, like “login work” or “Lisbon trip”"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit">Sort again</Button>
      </form>
      <p className="small">
        Sorted with simple rules on this computer.{' '}
        <button type="button" className="link" onClick={() => onScreen('tidy')}>
          Suggest tab groups instead
        </button>
      </p>
      {!value ? <Waiting failed={failed} load={load} /> : null}
      {pile('save', 'Save and close', 'findable later in search')}
      {pile('keep', 'Keep open', 'nothing happens to these')}
      {value ? (
        <div className="line">
          <Button variant="go" disabled={state.busy || !save.length} onClick={apply}>
            {save.length ? `Save and close ${many(save.length, 'tab')}` : 'Nothing to close'}
          </Button>
          <span className="soft small">
            Nothing happens until you press this, and Undo brings it all back.
          </span>
        </div>
      ) : null}
      <SaidBar state={state} />
    </Screen>
  );
}
