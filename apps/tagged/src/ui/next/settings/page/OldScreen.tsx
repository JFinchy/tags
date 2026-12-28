import { Button } from '../../parts';
import { hostOf, Line, many, SaidBar, Screen, Waiting } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import { type Result, type ScreenProps, undoStep } from '../kit';

type Page = Result<'old.pages'>['pages'][number];
type Action = 'keep' | 'archive' | 'remove';

const monthsAgo = (at: number) => {
  const n = Math.round((Date.now() - at) / (30.4 * 86_400_000));
  return n < 24 ? `${n} months ago` : `${Math.floor(n / 12)} years ago`;
};

/** Saved pages nobody opened for half a year: keep, archive or remove each one (`tags-1k0r`). */
export function OldScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  const { value, failed, load } = useLoad(transport, 'old.pages', ['saved', 'history']);
  if (!value) {
    return (
      <Screen title="Not opened for half a year" onBack={onBack}>
        <Waiting failed={failed} load={load} />
      </Screen>
    );
  }
  const { pages, total } = value;
  const act = (list: readonly Page[], action: Action) =>
    void state.run(async () => {
      const { summary, step } = await transport.send('old.do', {
        keys: list.map((p) => p.key),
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
  return (
    <Screen title="Not opened for half a year" onBack={onBack}>
      <p className="soft">
        Nothing happens to these unless you choose. Archived pages keep their tags and turn up when
        you search, but leave your lists. Opening one brings it back.
      </p>
      {pages.map((p) => (
        <Line
          key={p.key}
          title={p.title}
          detail={`${hostOf(p.url)}, last used ${monthsAgo(p.lastUsed)}${p.tags.length ? `, #${p.tags.join(' #')}` : ''}`}
          site={hostOf(p.url)}
          url={p.url}
        >
          <Three what={p.title} last="Remove" busy={state.busy} onDo={(a) => act([p], a)} />
        </Line>
      ))}
      {pages.length ? null : <p>All done. Tagged asks again when there are more.</p>}
      {total > pages.length ? (
        <p className="soft small">
          The oldest {pages.length} of {many(total, 'page')}.
        </p>
      ) : null}
      <div className="line">
        {pages.length > 1 ? (
          <Button disabled={state.busy} onClick={() => act(pages, 'archive')}>
            Archive all {pages.length}
          </Button>
        ) : null}
        <Button {...(pages.length ? {} : { variant: 'go' as const })} onClick={onBack}>
          {pages.length ? 'Not now' : 'Done'}
        </Button>
      </div>
      <SaidBar state={state} />
    </Screen>
  );
}

/** The three answers about one page or bookmark. */
export function Three({
  what,
  last,
  busy,
  onDo,
}: {
  what: string;
  last: string;
  busy: boolean;
  onDo: (action: Action) => void;
}) {
  const answers: ReadonlyArray<[Action, string]> = [
    ['keep', 'Keep'],
    ['archive', 'Archive'],
    ['remove', last],
  ];
  return (
    <>
      {answers.map(([action, word]) => (
        <Button
          key={action}
          disabled={busy}
          aria-label={`${word}: ${what}`}
          onClick={() => onDo(action)}
        >
          {word}
        </Button>
      ))}
    </>
  );
}
