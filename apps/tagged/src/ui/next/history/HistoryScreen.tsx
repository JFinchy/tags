import type { PaletteTransport } from '../../runtime-client';
import { ConfirmButton } from '../ConfirmButton';
import { Button, Small } from '../parts';
import { many, SaidBar, Screen, Waiting } from '../Screen';
import { useLoad, useRun } from '../use-rpc';
import { flipStep, type Step } from './latest';

/** The most the worker lists. */
const MOST = 200;

/** Titles of the pages a step touched. Each kind of step keeps its own shape of parts. */
export function touched(step: Step): string[] {
  const titles = step.parts.flatMap(({ payload }) => {
    const p = payload as { title?: unknown; url?: unknown } | null;
    const text = typeof p?.title === 'string' && p.title ? p.title : p?.url;
    return typeof text === 'string' && text ? [text] : [];
  });
  return [...new Set(titles)];
}

export function dayOf(at: number, now: number): string {
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(at) === day(now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day(at) === yesterday.toDateString()) return 'Yesterday';
  return new Date(at).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

const timeOf = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Every step of the last 7 days, each undone or done again by itself (`tags-v9tj`). */
export function HistoryScreen({
  transport,
  onBack,
  now = Date.now(),
}: {
  transport: PaletteTransport;
  onBack: () => void;
  now?: number;
}) {
  const state = useRun();
  const { value, failed, load } = useLoad(transport, 'history.list', ['history', 'tabs', 'saved'], {
    limit: MOST,
  });
  const entries = value?.entries ?? [];
  const days = new Map<string, Step[]>();
  for (const e of entries) {
    const day = dayOf(e.at, now);
    days.set(day, [...(days.get(day) ?? []), e]);
  }
  const act = (work: () => Promise<string>) =>
    void state.run(async () => {
      try {
        return await work();
      } finally {
        // Another window may have undone it first: show what is true now, also after a failure.
        await load();
      }
    });

  return (
    <Screen title="History" onBack={onBack}>
      {!value ? (
        <Waiting failed={failed} load={load} />
      ) : entries.length === 0 ? (
        <p>Nothing yet. Close, tag or move something and it shows up here, ready to undo.</p>
      ) : (
        <>
          <p className="soft">Undo any one of these. Everything else stays as it is.</p>
          {[...days].map(([day, steps]) => (
            <section key={day} aria-label={day}>
              <h3 className="set-head">{day}</h3>
              {steps.map((e) => {
                const back = e.status !== 'undone';
                const titles = touched(e);
                const more = titles.length - 2;
                const half = e.status === 'partial' || e.status === 'pending';
                return (
                  <div key={e.id} className={back ? 'sort step' : 'sort step gone'}>
                    <time className="soft small" dateTime={new Date(e.at).toISOString()}>
                      {timeOf(e.at)}
                    </time>
                    <span className="what">
                      <b dir="auto">
                        <span className="t">{e.label}</span>
                      </b>
                      {titles.length > 0 ? (
                        <small dir="auto">
                          {titles.slice(0, 2).join(', ')}
                          {more > 0 ? ` and ${more} more` : ''}
                        </small>
                      ) : null}
                      {half ? (
                        <small>
                          {e.status === 'partial'
                            ? 'Only part of it is undone.'
                            : 'This did not finish.'}
                        </small>
                      ) : null}
                      {e.gone ? (
                        <small>
                          {back
                            ? 'This can no longer be undone.'
                            : 'This can no longer be done again.'}
                        </small>
                      ) : null}
                    </span>
                    {e.gone ? null : (
                      <Button
                        disabled={state.busy}
                        of={e.label}
                        onClick={() => act(() => flipStep(transport, e, back))}
                      >
                        {back ? 'Undo' : 'Do again'}
                      </Button>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
          <Small>
            Kept for 7 days on this computer. ⌘Z undoes the latest, ⌘⇧Z puts it back. While you are
            typing, ⌘Z undoes your typing first.
            {entries.length === MOST ? ` The latest ${MOST} are listed.` : ''}
          </Small>
          <div className="line">
            <ConfirmButton
              label="Clear History"
              sure="Clear it? None of this can be undone after"
              disabled={state.busy}
              onConfirm={() =>
                act(async () => {
                  const { cleared } = await transport.send('history.clear', {});
                  return `History cleared: ${many(cleared, 'step')}.`;
                })
              }
            />
          </div>
        </>
      )}
      <SaidBar state={state} />
    </Screen>
  );
}
