import { Button } from '../../parts';
import { hostOf, Line, SaidBar, Screen, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import { type Result, type ScreenProps, undoStep } from '../kit';
import { Three } from './OldScreen';

type Mark = Result<'old.bookmarks'>['never'][number];
const when = (at: number) =>
  new Date(at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

/** The person's own bookmarks that were not opened for a year, or never (`tags-1k0r`). */
export function MarksScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  const { value, failed, load } = useLoad(transport, 'old.bookmarks', ['saved', 'history']);
  if (!value) {
    return (
      <Screen title="Tidy your bookmarks" onBack={onBack}>
        <Waiting failed={failed} load={load} />
      </Screen>
    );
  }
  const { never, year, total } = value;
  const all = [...never, ...year];
  const act = (list: readonly Mark[], action: 'keep' | 'archive' | 'remove') =>
    void state.run(async () => {
      const { summary, step } = await transport.send('old.doBookmarks', {
        // As many as one message may name.
        ids: list.slice(0, 200).map((b) => b.id),
        action,
      });
      await load();
      const undo = undoStep(transport, step);
      return {
        text: summary,
        undo:
          undo &&
          (async () => {
            const said = await undo();
            await load();
            return said;
          }),
      };
    });
  const part = (title: string, list: readonly Mark[], n: number) =>
    list.length ? (
      <section className="section" data-part="section" aria-label={title}>
        <header>
          <h3>
            {title} {n.toLocaleString('en-US')}
          </h3>
          {n > list.length ? <span className="soft small">the first {list.length}</span> : null}
        </header>
        {list.map((b) => (
          <Line
            key={b.id}
            title={b.title}
            detail={`${hostOf(b.url)}${b.folder ? `, in ${b.folder}` : ''}${b.lastUsed ? `, last opened ${when(b.lastUsed)}` : ''}`}
            site={hostOf(b.url)}
            url={b.url}
          >
            <Three what={b.title} last="Delete" busy={state.busy} onDo={(a) => act([b], a)} />
          </Line>
        ))}
      </section>
    ) : null;
  return (
    <Screen title="Tidy your bookmarks" onBack={onBack}>
      <p className="soft">
        Chrome remembers when a bookmark was last opened. Tagged does not read your history for
        this. Archive keeps the page in Tagged, found by search, and leaves the bookmark alone.
        Delete takes it out of Chrome’s bookmarks, and can be undone for 7 days.
      </p>
      {part('Never opened', never, total.never)}
      {part('Not opened for a year', year, total.year)}
      {all.length ? null : <p>All done. Every bookmark is in use, or you have looked at it.</p>}
      <div className="line">
        <Button variant="go" onClick={onBack}>
          {all.length ? 'Done for now' : 'Done'}
        </Button>
        {all.length > 1 ? (
          <Button disabled={state.busy} onClick={() => act(all, 'archive')}>
            Archive {Math.min(all.length, 200)}
          </Button>
        ) : null}
      </div>
      <SaidBar state={state} />
    </Screen>
  );
}
