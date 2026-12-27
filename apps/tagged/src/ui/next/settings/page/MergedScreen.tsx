import { useCallback, useEffect, useState } from 'react';
import type { FinishedTab } from '../../../../background/messages.github';
import { Button, LinkButton } from '../../parts';
import { many, SaidBar, Screen, Tick, Waiting } from '../../Screen';
import { useRun } from '../../use-rpc';
import { type ScreenProps, undoStep } from '../kit';
import { latestStep } from './steps';

/** Tabs of pull requests that are merged or closed, and which to put away. */
export function MergedScreen({ transport, onBack, onScreen }: ScreenProps) {
  const state = useRun();
  const [tabs, setTabs] = useState<FinishedTab[]>();
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [more, setMore] = useState(0);
  const [failed, setFailed] = useState(false);

  /** `seen`: in the batches before, so the next one does not repeat them. */
  const [seen, setSeen] = useState<number[]>([]);
  const load = useCallback(
    async (skip: number[] = []) => {
      setFailed(false);
      try {
        const r = await transport.send('github.finished', { seen: skip });
        setTabs(r.tabs);
        setMore(r.more);
        setTicked(new Set(r.tabs.filter((t) => t.ticked).map((t) => t.tabId)));
        setSeen([...skip, ...r.tabs.map((t) => t.tabId)]);
      } catch {
        setFailed(true);
      }
    },
    [transport]
  );
  useEffect(() => void load(), [load]);

  const chosen = (tabs ?? []).filter((t) => ticked.has(t.tabId));
  const close = () =>
    void state.run(async () => {
      const since = Date.now();
      const list = chosen.map(({ tabId, url }) => ({ tabId, url }));
      const { summary } = await transport.send('github.shelve', { tabs: list });
      const id = await latestStep(transport, since).catch(() => undefined);
      await load();
      return { text: summary, undo: undoStep(transport, id) };
    });
  return (
    <Screen title="Merged or closed" onBack={() => onScreen('github')}>
      <p className="soft">
        Ticked tabs are saved, then closed. GitHub is asked again first. Tagged cannot see text you
        typed and have not sent, so check for a comment you were writing.
      </p>
      {!tabs ? <Waiting failed={failed} load={() => load()} /> : null}
      {tabs?.length === 0 ? <p>No tabs left over from finished pull requests.</p> : null}
      {tabs?.map((t) => (
        <Tick
          key={t.tabId}
          label={t.title}
          hint={`${t.name}, ${t.state}${t.reason ? `. Not ticked: ${t.reason}` : ''}${t.split ? '. In a split view: the other side stays open unless it is ticked' : ''}`}
          checked={ticked.has(t.tabId)}
          disabled={state.busy}
          onChange={(on) => {
            const next = new Set(ticked);
            if (on) next.add(t.tabId);
            else next.delete(t.tabId);
            setTicked(next);
          }}
        />
      ))}
      {tabs?.length ? (
        <div className="line">
          <Button variant="go" disabled={state.busy || chosen.length === 0} onClick={close}>
            Save and close {many(chosen.length, 'tab')}
          </Button>
        </div>
      ) : null}
      {more > 0 ? (
        <p>
          {many(more, 'more tab')} after these.{' '}
          <LinkButton disabled={state.busy} onClick={() => void load(seen)}>
            Show the next ones
          </LinkButton>
        </p>
      ) : null}
      <div className="line">
        <LinkButton onClick={onBack}>All settings</LinkButton>
      </div>
      <SaidBar state={state} />
    </Screen>
  );
}
