import { useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../../../../background/messages';
import type { TagColor } from '../../../../domain/db';
import { resultTarget, resultTitle, resultUrl } from '../../../palette-results';
import { useShortcut } from '../../../SetupView';
import { usePaletteQuery } from '../../../usePaletteQuery';
import { Button, LinkButton, Tag } from '../../parts';
import { hostOf, Line, many, SaidBar, Screen, Tick, Waiting } from '../../Screen';
import { THEMES, type ThemeId } from '../../themes/catalog';
import { useLoad, useRun } from '../../use-rpc';
import { type Run, type ScreenProps, undoStep } from '../kit';
import { Bookmarks, type Pending } from './Bookmarks';
import { ImportPart } from './ImportPart';
import { forgetDrafts } from './kept';
import { MarksScreen } from './MarksScreen';
import { latestStep } from './steps';
import { TidyPart } from './TidyScreen';

type State = MessageMap['setup.state']['result'];
type Patch = MessageMap['setup.save']['args'];
type Part = Pick<ScreenProps, 'transport'> & { state: Run };

export const STEPS = [
  'Welcome',
  'Your bookmarks',
  'Your open tabs',
  'Coming from another extension?',
  'Try it',
  'Make it yours',
] as const;
const LAST = STEPS.length - 1;

/** Six optional steps over the person's own tabs and bookmarks (`tags-6wob`). */
export function SetupScreen(props: ScreenProps) {
  const { transport, onBack, onScreen, onHome } = props;
  /** Looking through old bookmarks, which leads back to the same step. */
  const [tidying, setTidying] = useState(false);
  const state = useRun();
  const [setup, setSetup] = useState<State>();
  const [failed, setFailed] = useState(0);
  const pending: Pending = useRef(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `failed` tries again
  useEffect(() => {
    let alive = true;
    transport.send('setup.state', {}).then(
      // A finished setup opened again starts from the beginning.
      (s) => alive && setSetup(s.status === 'done' ? { ...s, step: 0 } : s),
      () => alive && setFailed((n) => n || 1)
    );
    return () => {
      alive = false;
    };
  }, [transport, failed]);

  if (!setup) {
    return (
      <Screen title="Setup" onBack={onBack}>
        <Waiting failed={failed > 0} load={async () => setFailed(failed + 1)} />
      </Screen>
    );
  }
  if (tidying) return <MarksScreen {...props} onBack={() => setTidying(false)} />;
  // The old setup had one more screen, after the last step.
  const step = Math.min(setup.step, LAST);
  const save = (patch: Patch) => {
    const { tidy, ...rest } = patch;
    setSetup((old) => {
      const next = { ...(old as State), ...rest };
      if (tidy === null) delete next.tidy;
      else if (tidy) next.tidy = tidy;
      return next;
    });
    // A step that could not be remembered is not worth stopping the person for.
    void transport.send('setup.save', patch).catch(() => undefined);
  };
  /** What is ticked here is not lost by leaving: it is done first, and a failure stays in view. */
  const after = async (then: () => void | Promise<void>) => {
    if (pending.current && !(await pending.current())) return;
    await then();
  };
  const go = (to: number) =>
    void after(() => {
      state.setSaid(undefined);
      save({ step: to, status: 'active' });
    });
  const leave = (patch: Patch, text: string) =>
    void after(async () => {
      // The next screen asks whether the setup is done, so that is written down first.
      await transport.send('setup.save', patch).catch(() => undefined);
      onHome?.(text);
    });

  const part = { transport, state };
  return (
    // A new step is a new screen: its title takes the keyboard, and it starts at the top.
    <Screen key={step} title={STEPS[step] as string} onBack={onBack}>
      <div
        role="progressbar"
        aria-label="Setup"
        aria-valuemin={1}
        aria-valuemax={STEPS.length}
        aria-valuenow={step + 1}
        style={{ display: 'flex', gap: 5 }}
      >
        {STEPS.map((title, i) => (
          <i
            key={title}
            style={{
              flex: 1,
              height: 3,
              borderRadius: 2,
              background: i <= step ? 'var(--ink)' : 'var(--press)',
            }}
          />
        ))}
      </div>
      {step === 0 ? <Welcome {...part} /> : null}
      {step === 1 ? (
        <Bookmarks {...part} pending={pending} onTidy={() => void after(() => setTidying(true))} />
      ) : null}
      {step === 2 ? (
        <OpenTabs {...part} last={setup.tidy} onGrouped={(tidy) => save({ tidy: tidy ?? null })} />
      ) : null}
      {step === 3 ? <ImportPart transport={transport} /> : null}
      {step === 4 ? <TryIt {...part} /> : null}
      {step === 5 ? <Yours {...part} onAi={() => onScreen('ai')} /> : null}
      <div className="line" style={{ paddingTop: 14, borderTop: '1px solid var(--line)' }}>
        {step > 0 ? (
          <Button disabled={state.busy} onClick={() => go(step - 1)}>
            Back
          </Button>
        ) : null}
        <Button
          variant="go"
          disabled={state.busy}
          onClick={() => {
            if (step < LAST) return go(step + 1);
            forgetDrafts();
            leave({ step: 0, status: 'done' }, 'You are set. Everything here is in Settings too.');
          }}
        >
          {step < LAST ? 'Next' : 'Start using Tagged'}
        </Button>
        <LinkButton
          className="small"
          style={{ textDecoration: 'none' }}
          disabled={state.busy}
          onClick={() =>
            leave(
              { step, status: 'active' },
              'Saved your place. Finish setup is at the bottom of Settings.'
            )
          }
        >
          Finish later
        </LinkButton>
        <span className="right" />
        <span className="soft small">
          Step {step + 1} of {STEPS.length}. Every step is optional.
        </span>
      </div>
      <SaidBar state={state} />
    </Screen>
  );
}

function Welcome({ transport }: Part) {
  const { value: n, failed } = useLoad(transport, 'setup.counts');
  const counts = n
    ? ([
        [n.tabs, 'open tab'],
        [n.bookmarks, 'bookmark'],
        [n.windows, 'window'],
        [n.duplicates, 'tab open twice', 'tabs open twice'],
      ] as const)
    : [];
  return (
    <>
      <p style={{ fontSize: 16 }}>
        Tag web pages, then find any open tab, bookmark or saved page with one search.
      </p>
      <div className="line" data-part="counts" style={{ gap: '8px 28px' }}>
        {counts.map(([count, one, more = `${one}s`]) => (
          <span key={one} className="soft">
            <b style={{ fontSize: 20, color: 'var(--ink)' }}>{count.toLocaleString('en-US')}</b>{' '}
            {count === 1 ? one : more}
          </span>
        ))}
        {n ? null : (
          <span className="soft">
            {failed ? 'Your tabs and bookmarks could not be counted.' : 'Counting…'}
          </span>
        )}
      </div>
      <p className="soft">
        Setting up takes about two minutes. Nothing is closed or changed without asking, and
        everything stays on this computer.
      </p>
    </>
  );
}

/** Tabs looked at for a tag, and shown, at once. */
const LOOK = 60;
const SHOW = 8;
interface Hint {
  key: string;
  url: string;
  title: string;
  tag: string;
  color: TagColor;
}

function OpenTabs({
  transport,
  state,
  last,
  onGrouped,
}: Part & {
  last: State['tidy'];
  onGrouped: (made: State['tidy']) => void;
}) {
  const [hints, setHints] = useState<Hint[]>();
  const [grouping, setGrouping] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      const { open } = await transport.send('tabs.list', { savedLimit: 1 });
      const bare = open.filter((t) => /^https?:/.test(t.url) && !t.tags.length).slice(0, LOOK);
      const found = await Promise.all(
        bare.map(async ({ id, url, title }) => {
          const [tag] = await transport.send('tags.suggestForPage', { url, limit: 1 });
          return tag
            ? [{ key: id, url, title: title || url, tag: tag.name, color: tag.color }]
            : [];
        })
      );
      return found.flat();
    })().then(
      (found) => alive && setHints(found),
      () => alive && setHints([])
    );
    return () => {
      alive = false;
    };
  }, [transport]);

  const add = (list: readonly Hint[]) =>
    void state.run(async () => {
      const since = Date.now();
      const done: string[] = [];
      try {
        for (const { key, url, title, tag } of list) {
          await transport.send('tags.tagPage', { url, title, tags: [tag] });
          done.push(key);
        }
      } finally {
        setHints((all) => all?.filter((h) => !done.includes(h.key)));
      }
      const [one] = list;
      if (list.length > 1 || !one) return `Tagged ${many(list.length, 'page')}.`;
      const step = await latestStep(transport, since).catch(() => undefined);
      return { text: `Put #${one.tag} on “${one.title}”.`, undo: undoStep(transport, step) };
    }, 'Not every page could be tagged.');
  const group = () =>
    void state.run(async () => {
      const { summary } = await transport.send('commands.run', { id: 'snapshot-now' });
      setGrouping(true);
      return summary;
    }, 'Your tabs could not be saved first, so nothing is suggested. Try again.');
  const shown = hints?.slice(0, SHOW) ?? [];

  return (
    <>
      {shown.length ? (
        <>
          <p>These look like they belong together.</p>
          {shown.map((h) => (
            <Line
              key={h.key}
              site={hostOf(h.url)}
              url={h.url}
              title={h.title}
              detail={`Other pages of ${hostOf(h.url)} have this tag`}
            >
              <Tag name={h.tag} color={h.color} />
              <Button
                aria-label={`Add #${h.tag} to ${h.title}`}
                disabled={state.busy}
                onClick={() => add([h])}
              >
                Add
              </Button>
            </Line>
          ))}
          {shown.length > 1 ? (
            <div className="line">
              <Button disabled={state.busy} onClick={() => add(shown)}>
                Add them all
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <p className="soft">
          {hints ? 'No tags to suggest for your open tabs yet.' : 'Looking at your open tabs…'}
        </p>
      )}
      {last ? (
        <div className="line">
          <span>{last.summary}</span>
          <LinkButton
            disabled={state.busy}
            onClick={() =>
              void state.run(async () => {
                const { summary } = await transport.send('tidy.undo', { id: last.id });
                onGrouped(undefined);
                return summary;
              })
            }
          >
            Undo these groups
          </LinkButton>
        </div>
      ) : null}
      {grouping ? (
        <TidyPart {...{ transport, state }} groupsOnly onGrouped={onGrouped} />
      ) : (
        <div className="line">
          <Button disabled={state.busy} onClick={group}>
            Suggest tab groups
          </Button>
          <span className="soft small">Your open tabs are saved first. Nothing is closed.</span>
        </div>
      )}
    </>
  );
}

function TryIt({ transport, state }: Part) {
  const [typed, setTyped] = useState('');
  const { results, current } = usePaletteQuery(transport, typed, []);
  const { shortcut, pressed } = useShortcut(transport);
  const found = typed.trim()
    ? (results ?? []).filter((r) => r.kind !== 'workspace').slice(0, SHOW)
    : [];
  return (
    <>
      <div className="form">
        <label>
          Type part of a page you have open or saved
          <input
            className="text"
            data-part="input"
            autoComplete="off"
            placeholder="part of its name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
      </div>
      {found.map((r) => (
        <Line
          key={r.key}
          site={hostOf(resultUrl(r) ?? '')}
          url={resultUrl(r)}
          title={resultTitle(r)}
          detail={`${r.kind === 'tab' ? 'Open' : 'Saved'}, ${resultUrl(r)}`}
        >
          <LinkButton
            aria-label={`${r.kind === 'tab' ? 'Go to it:' : 'Open'} ${resultTitle(r)}`}
            onClick={() => {
              const target = resultTarget(r);
              if (!target) return;
              void state.run(async () => {
                await transport.send('results.open', { target });
                return undefined;
              }, 'That page could not be opened.');
            }}
          >
            {r.kind === 'tab' ? 'Go to it' : 'Open'}
          </LinkButton>
        </Line>
      ))}
      <output className="soft small">
        {typed.trim() && current && !found.length ? 'Nothing found.' : ''}
      </output>
      <div className="line">
        <output>
          {shortcut === undefined ? (
            'Looking for your shortcut…'
          ) : shortcut ? (
            <>
              From any page, press <kbd>{shortcut}</kbd> or the T button.{' '}
              {pressed ? 'It works.' : 'Press it now to check.'}
            </>
          ) : (
            'No shortcut is set yet. The T button works; a shortcut is quicker.'
          )}
        </output>
        <Button
          onClick={() => void transport.send('setup.openShortcuts', {}).catch(() => undefined)}
        >
          Open Chrome’s shortcut settings
        </Button>
      </div>
      <p>
        In the address bar, type <kbd>t</kbd>, a space, then your search.
      </p>
    </>
  );
}

const COLORS: readonly ThemeId[] = ['forest', 'night', 'dracula', 'paper', 'nord', 'caramellatte'];

function Yours({ transport, state, onAi }: Part & { onAi: () => void }) {
  const look = useLoad(transport, 'settings.get', ['settings']);
  const shelf = useLoad(transport, 'shelf.state', ['settings']);
  const twice = useLoad(transport, 'duplicates.get', ['settings']);
  const memory = useLoad(transport, 'performance.get', ['settings']);
  const theme = look.value?.look?.theme;
  const paint = (id: ThemeId | null, text: string) =>
    void state.run(async () => {
      await transport.send('settings.set', { section: 'look', patch: { theme: id } });
      await look.load();
      return text;
    });
  const set = (work: () => Promise<unknown>, load: () => Promise<void>, text: string) =>
    void state.run(async () => {
      await work();
      await load();
      return text;
    });
  const jumps = twice.value?.settings.action === 'jump';
  const suspends = memory.value?.view.settings.memory.action === 'suspend';
  return (
    <>
      <p>Pick your colors. You can change them any time.</p>
      <div className="themes">
        {COLORS.map((id) => (
          <button
            key={id}
            type="button"
            className="theme"
            data-part="theme"
            aria-pressed={theme === id}
            disabled={state.busy}
            style={{ background: THEMES[id].b1, color: THEMES[id].ink }}
            onClick={() => paint(id, `${THEMES[id].label} it is.`)}
          >
            {THEMES[id].label}
          </button>
        ))}
      </div>
      {theme ? (
        <LinkButton
          disabled={state.busy}
          onClick={() => paint(null, 'Colors follow your computer.')}
        >
          Follow the computer instead
        </LinkButton>
      ) : null}
      <Tick
        label="Save and close tabs I have stopped using"
        hint="Off unless you turn it on. You can always bring them back."
        checked={shelf.value?.settings.enabled === true}
        disabled={state.busy || !shelf.value?.settingsOk}
        onChange={(enabled) =>
          set(
            () => transport.send('shelf.settings.set', { patch: { enabled } }),
            shelf.load,
            enabled ? 'On. Tabs you stop using are saved, then closed.' : 'Off.'
          )
        }
      />
      <Tick
        label="Go to the page that is already open"
        hint="Instead of opening the same page a second time."
        checked={jumps}
        disabled={state.busy || !twice.value}
        onChange={(on) =>
          set(
            () => transport.send('duplicates.set', { patch: { action: on ? 'jump' : 'flag' } }),
            twice.load,
            on ? 'On.' : 'Off.'
          )
        }
      />
      <Tick
        label="Suspend tabs I have not used when memory is low"
        hint="They stay in place and load again when you go to them. Nothing is closed."
        checked={suspends}
        disabled={state.busy || !memory.value}
        onChange={(on) =>
          set(
            () =>
              transport.send('performance.set', {
                patch: { memory: { action: on ? 'suspend' : 'flag' } },
              }),
            memory.load,
            on ? 'On.' : 'Off.'
          )
        }
      />
      <div className="line">
        <LinkButton onClick={onAi}>Set up AI suggestions</LinkButton>
      </div>
    </>
  );
}
