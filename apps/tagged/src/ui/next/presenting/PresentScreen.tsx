import { useContext, useEffect, useState } from 'react';
import type { PresentingPreview } from '../../../background/presenting';
import type { PresentingState } from '../../../domain/visibility/filter';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { many, Screen, Tick, Waiting } from '../Screen';
import { useLoad } from '../use-rpc';
import { type Choice, lastChoice } from './choice';
import { StopPresenting } from './Held';
import './presenting.css';

/** Choose what people may see, or stop (`tags-70ck`). */
export function PresentScreen({
  transport,
  state,
  onStart,
  onBack,
}: {
  transport: PaletteTransport;
  state: PresentingState | undefined;
  onStart: (choice: Choice) => void;
  onBack: () => void;
}) {
  const stop = useContext(StopPresenting);
  if (state?.on) {
    const since =
      state.since &&
      new Date(state.since).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return (
      <Screen title="Presenting" onBack={onBack}>
        <p>
          {since ? `On since ${since}. ` : ''}What is hidden is not listed here, in case people can
          see your screen.
        </p>
        <div className="line">
          <Button variant="go" onClick={stop}>
            Stop presenting
          </Button>
        </div>
      </Screen>
    );
  }
  return <Choose transport={transport} was={state} onStart={onStart} onBack={onBack} />;
}

function awayWords({ go, aside, stay }: PresentingPreview['away']): string {
  return [
    go ? ` ${go} will be put away${aside ? `, ${aside} of them in a minimized window` : ''}.` : '',
    stay
      ? ` ${stay} ${stay === 1 ? 'stays' : 'stay'} in the tab strip: pinned, playing sound, or in a shared group you still show.`
      : '',
  ].join('');
}

function Choose({
  transport,
  was,
  onStart,
  onBack,
}: {
  transport: PaletteTransport;
  was: PresentingState | undefined;
  onStart: (choice: Choice) => void;
  onBack: () => void;
}) {
  const list = useLoad(transport, 'workspaces.list', ['saved']);
  const active = useLoad(transport, 'workspaces.active');
  const spaces = list.value?.workspaces;
  const [mode, setMode] = useState<Choice['mode']>();
  const [keep, setKeep] = useState<string>();
  const [hide, setHide] = useState<string[]>();
  const [count, setCount] = useState<PresentingPreview>();
  const [put, setPut] = useState<boolean>();
  const away = put ?? was?.away ?? true;

  const has = (id: string | null | undefined) => spaces?.some((s) => s.id === id);
  const how = mode ?? (spaces?.length === 0 ? 'except' : (lastChoice(was)?.mode ?? 'only'));
  const kept =
    [keep, was?.keepId, active.value?.active?.id].find((id) => has(id)) ?? spaces?.[0]?.id;
  const hidden = (hide ?? was?.hideIds ?? []).filter(has);
  const choice: Choice | undefined =
    how === 'only'
      ? kept
        ? { on: true, mode: 'only', keepId: kept, away }
        : undefined
      : { on: true, mode: 'except', hideIds: hidden, away };
  const asked = spaces && choice ? JSON.stringify(choice) : '';

  useEffect(() => {
    if (!asked) return;
    let alive = true;
    transport.send('presenting.preview', JSON.parse(asked)).then(
      (n) => alive && setCount(n),
      () => alive && setCount(undefined)
    );
    return () => {
      alive = false;
    };
  }, [asked, transport]);

  return (
    <Screen title="Presenting" onBack={onBack}>
      {spaces ? (
        <div className="form present">
          <p className="soft">
            For when people can see your screen. Tagged hides pages, notes and suggestions until you
            stop.
          </p>
          <div className="line">
            <span>Show</span>
            <fieldset className="seg" data-part="segments" aria-label="What to show">
              {(['only', 'except'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  data-part="segment"
                  aria-pressed={how === id}
                  onClick={() => setMode(id)}
                >
                  {id === 'only' ? 'only one workspace' : 'everything except'}
                </button>
              ))}
            </fieldset>
          </div>
          <fieldset
            className="present-spaces"
            aria-label={how === 'only' ? 'Workspace to show' : 'Workspaces to hide'}
          >
            {spaces.map((s) => (
              <label key={s.id} className="sort">
                <input
                  type={how === 'only' ? 'radio' : 'checkbox'}
                  className={how === 'only' ? 'rb' : 'cb'}
                  data-part={how === 'only' ? undefined : 'checkbox'}
                  name="present-space"
                  checked={how === 'only' ? kept === s.id : hidden.includes(s.id)}
                  onChange={(e) => {
                    if (how === 'only') setKeep(s.id);
                    else
                      setHide(
                        e.target.checked ? [...hidden, s.id] : hidden.filter((id) => id !== s.id)
                      );
                  }}
                />
                <span className={`face c-${s.color}`} aria-hidden="true">
                  {s.emoji}
                </span>
                <span className="what">
                  <b dir="auto">{s.name}</b>
                  <small>{many(s.preview.matched.length, 'page')}</small>
                </span>
              </label>
            ))}
            {spaces.length ? null : (
              <p className="soft">
                You have no workspaces yet. Notes and suggestions are hidden, and all pages show.
                Make a workspace to hide its pages.
              </p>
            )}
          </fieldset>
          <Tick
            label="Also put the hidden tabs away until I stop"
            hint="Chrome’s own tab strip still shows them otherwise. Tagged cannot hide that."
            checked={away}
            onChange={setPut}
          />
          {away ? (
            <p className="soft small">
              Private sites, shared groups and pages that are not websites are never saved or
              closed. They wait in a minimized window. If Chrome refuses, they stay in the tab
              strip. Private windows are left alone.
            </p>
          ) : null}
          <output>
            {count
              ? `${many(count.pages, 'page')} hidden${count.open ? `, ${count.open} of them open in Chrome now` : ''}. The page you are on always shows. Private sites never do.${away ? awayWords(count.away) : ''}`
              : ''}
          </output>
          <div className="line">
            <Button variant="go" disabled={!choice} onClick={() => choice && onStart(choice)}>
              Start presenting
            </Button>
            <span className="soft small">⌥K stops, and starts again the same way.</span>
          </div>
        </div>
      ) : (
        <Waiting failed={list.failed} load={list.load} />
      )}
    </Screen>
  );
}
