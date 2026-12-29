/**
 * The setup (`#setup`): short steps over the person's own tabs and bookmarks. Every step can be
 * skipped and Back works. What a step did is stored by that step's own feature, so closing the tab
 * loses nothing; only the step number is kept here.
 */
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import { AdoptSection } from './AdoptSection';
import { busyButton, describeJob, FolderTagsPanel, FolderTagsProgress } from './FolderTagsPanel';
import { folderDriver, useFolderRun } from './folder-tags-driver';
import { ImportersCard } from './ImportersCard';
import { resultTarget, resultTitle, resultUrl } from './palette-results';
import type { PaletteTransport } from './runtime-client';
import { WelcomeCard } from './ShelfView';
import { TidyView } from './TidyView';
import { usePaletteQuery } from './usePaletteQuery';

type Counts = MessageMap['setup.counts']['result'];
type SetupState = MessageMap['setup.state']['result'];
type Patch = MessageMap['setup.save']['args'];

export const SETUP_STEPS = [
  { id: 'have', title: 'Welcome to Tagged' },
  { id: 'bookmarks', title: 'Your bookmarks' },
  { id: 'tabs', title: 'Your open tabs' },
  { id: 'import', title: 'Coming from another extension?' },
  { id: 'try', title: 'Try it' },
  { id: 'shelf', title: 'Shelf, if you want it' },
] as const;
type StepId = (typeof SETUP_STEPS)[number]['id'];
/** The number of the screen after the last step. */
const SUMMARY = SETUP_STEPS.length;
export const SHORTCUT_POLL_MS = 1_000;

const fmt = (n: number) => n.toLocaleString('en-US');

function WhatYouHave({ transport }: { transport: PaletteTransport }) {
  const [counts, setCounts] = useState<Counts>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    transport
      .send('setup.counts', {})
      .then((c) => alive && setCounts(c))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [transport]);

  const welcome = (
    <>
      <p className="text-base">
        Tagged lets you tag web pages, and find your open tabs, bookmarks and saved pages again with
        one search.
      </p>
      <p className="text-sm">
        Setting up takes about two minutes. Nothing is closed or changed without asking.
      </p>
    </>
  );
  if (failed) {
    return (
      <>
        {welcome}
        <p role="alert">Could not count your tabs and bookmarks.</p>
      </>
    );
  }
  if (!counts) return <span className="loading loading-spinner" role="img" aria-label="Counting" />;
  const items = [
    ['Open tabs', counts.tabs],
    ['Windows', counts.windows],
    ['Duplicate tabs', counts.duplicates],
    ['Bookmarked web pages', counts.bookmarks],
    ['Folders', counts.folders],
  ] as const;
  return (
    <>
      {welcome}
      <p className="text-sm">
        This is what you have now. The next steps make your bookmarks searchable and help you group
        your open tabs.
      </p>
      <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3" data-testid="setup-counts">
        {items.map(([label, n]) => (
          <div key={label} className="card bg-base-100 border border-base-300 p-3">
            <dt className="text-xs opacity-70">{label}</dt>
            <dd className="text-2xl font-semibold">{fmt(n)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm opacity-70">
        Private windows and private sites are not counted. Nothing has been changed.
      </p>
    </>
  );
}

type Pending = MutableRefObject<(() => Promise<void>) | null>;

function Bookmarks({ transport, pending }: { transport: PaletteTransport; pending: Pending }) {
  const addTicked = useCallback(async () => pending.current?.(), [pending]);
  return (
    <>
      <p className="text-sm">
        Tick the bookmark folders Tagged should search: some, all or none. They are added when you
        press Next.
      </p>
      <AdoptSection
        transport={transport}
        pending={pending}
        // An open list is out of date now. At once: in an effect it could wipe the list read next.
        onApplied={() => folderDriver(transport).setRows(undefined)}
      />
      <FolderTagsPanel transport={transport} before={addTicked} />
    </>
  );
}

function Tabs({
  transport,
  state,
  save,
}: {
  transport: PaletteTransport;
  state: SetupState;
  save: (patch: Patch) => void;
}) {
  const [snapshot, setSnapshot] = useState('');
  const [windows, setWindows] = useState({ here: true, others: 0 });
  useEffect(() => {
    let alive = true;
    transport
      .send('tidy.windows', {})
      .then((w) => alive && setWindows(w))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [transport]);
  return (
    <>
      <p className="text-sm">
        Tagged can put related tabs into Chrome tab groups. Pinned and grouped tabs, and private
        sites, are left as they are. A snapshot of your open tabs is saved first, nothing moves
        until you choose, and nothing is closed.
      </p>
      <TidyView
        transport={transport}
        setup={{
          windows,
          ...(state.tidy ? { last: state.tidy } : {}),
          beforeLook: async () => {
            const { summary } = await transport.send('commands.run', { id: 'snapshot-now' });
            setSnapshot(summary);
          },
          onResult: (tidy) => save({ tidy }),
        }}
      />
      <output className="text-xs opacity-70" data-testid="setup-snapshot">
        {snapshot}
      </output>
    </>
  );
}

const FOUND_SHOWN = 8;

/** The person's own tabs and saved pages, found with the search the palette uses. */
function TrySearch({ transport }: { transport: PaletteTransport }) {
  const [input, setInput] = useState('');
  const [problem, setProblem] = useState('');
  const { results, current } = usePaletteQuery(transport, input, []);
  const typed = input.trim() !== '';
  const found = (typed ? (results ?? []) : [])
    .filter((r) => r.kind !== 'workspace')
    .slice(0, FOUND_SHOWN);
  return (
    <div className="grid gap-2">
      <input
        type="search"
        className="input w-full"
        aria-label="Search your tabs and saved pages"
        placeholder="Type part of a page's name"
        dir="auto"
        value={input}
        onChange={(e) => {
          setInput(e.target.value);
          setProblem('');
        }}
      />
      <ul className="grid gap-1" aria-label="Found">
        {found.map((r) => (
          <li key={r.key}>
            <button
              type="button"
              className="btn btn-ghost btn-sm h-auto w-full justify-start text-left py-1"
              onClick={() => {
                const target = resultTarget(r);
                if (!target) return;
                void transport
                  .send('results.open', { target })
                  .catch(() => setProblem('Could not open that page.'));
              }}
            >
              <span className="grid min-w-0">
                <span className="truncate">
                  <bdi>{resultTitle(r)}</bdi>
                </span>
                <span className="truncate text-xs font-normal opacity-60">
                  {r.kind === 'tab' ? 'Open tab · ' : 'Saved · '}
                  {resultUrl(r)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <output className="text-xs opacity-70">
        {problem ||
          (!typed || !current
            ? ''
            : found.length === 0
              ? 'Nothing found.'
              : `${found.length} shown.`)}
      </output>
    </div>
  );
}

/** The palette shortcut, watched: it is set in another tab, and pressed anywhere. */
export function useShortcut(transport: PaletteTransport) {
  const [found, setFound] = useState<{ shortcut: string; pressedAt: number }>();
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    let alive = true;
    let first: number | undefined;
    const look = () =>
      transport
        .send('setup.shortcut', {})
        .then((r) => {
          if (!alive) return;
          first ??= r.pressedAt;
          if (r.pressedAt > first) setPressed(true);
          setFound(r);
        })
        .catch(() => undefined);
    void look();
    const timer = setInterval(() => void look(), SHORTCUT_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [transport]);
  return { shortcut: found?.shortcut, pressed };
}

function TryIt({ transport }: { transport: PaletteTransport }) {
  const { shortcut, pressed } = useShortcut(transport);
  return (
    <>
      <p className="text-sm">Find one of your pages: type part of its name here.</p>
      <TrySearch transport={transport} />
      <p className="text-sm">
        To do the same from anywhere, use the palette: the Tagged button in the toolbar, or a
        keyboard shortcut.
      </p>
      <div className="card bg-base-100 border border-base-300 p-3 gap-2">
        <output className="text-sm block" data-testid="setup-shortcut">
          {shortcut === undefined ? (
            'Looking for the shortcut…'
          ) : shortcut ? (
            <>
              The shortcut is <kbd className="kbd kbd-sm">{shortcut}</kbd>.{' '}
              {pressed ? 'It works.' : 'Press it now to check it.'}
            </>
          ) : (
            'No shortcut is set yet. Set one for "Open the Tagged palette" and it shows here.'
          )}
        </output>
        <div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void transport.send('setup.openShortcuts', {}).catch(() => undefined)}
          >
            Open Chrome's shortcut settings
          </button>
        </div>
      </div>
    </>
  );
}

function Summary({ transport, state }: { transport: PaletteTransport; state: SetupState }) {
  const [facts, setFacts] = useState<Array<[string, string, string]>>();
  const [run, driver] = useFolderRun(transport);
  useEffect(() => driver.watch(), [driver]);
  useEffect(() => {
    let alive = true;
    const ask = <T,>(p: Promise<T>) => p.catch(() => undefined);
    void Promise.all([
      ask(transport.send('adopt.get', {})),
      ask(transport.send('importers.status', {})),
      ask(transport.send('setup.shortcut', {})),
      ask(transport.send('shelf.state', {})),
    ]).then(([adopt, imported, shortcut, shelf]) => {
      if (!alive) return;
      const sel = adopt?.selection;
      const folders = sel?.folderIds.length ?? 0;
      const job = imported?.state;
      const unknown = 'Could not read this.';
      setFacts([
        [
          'Bookmarks in search',
          !sel
            ? unknown
            : sel.all
              ? 'All of them.'
              : folders
                ? `${folders} ${folders === 1 ? 'folder' : 'folders'}.`
                : 'None.',
          'On the Find page. Change it in Settings, under Data.',
        ],
        [
          'Tab groups',
          state.tidy ? `${state.tidy.summary}.` : 'Not used.',
          'In your tab strip. Suggest again on the Tidy page.',
        ],
        [
          'Import',
          !job
            ? 'Nothing imported.'
            : job.status === 'done'
              ? `${fmt(job.counts.added)} pages brought in.`
              : `Not finished: ${fmt(job.done)} of ${fmt(job.total)}.`,
          'Settings, under Data.',
        ],
        [
          'Palette shortcut',
          shortcut === undefined ? unknown : shortcut.shortcut || 'Not set.',
          "Change it in Chrome's shortcut settings. The toolbar button works too.",
        ],
        [
          'Shelf',
          shelf === undefined ? unknown : shelf.settings.enabled ? 'On.' : 'Off.',
          'On the Shelf page.',
        ],
      ]);
    });
    return () => {
      alive = false;
    };
  }, [transport, state.tidy]);

  if (!facts) return <span className="loading loading-spinner" role="img" aria-label="Loading" />;
  const unfinished = run.job !== null && run.job.status !== 'done';
  const all: Array<[string, string, string]> = [
    ...facts.slice(0, 1),
    [
      'Folder names as tags',
      run.job ? describeJob(run.job) : 'Not used.',
      'On the Tags page. Undo is in Settings, under Data.',
    ],
    ...facts.slice(1),
  ];
  return (
    <dl className="grid gap-2" data-testid="setup-summary">
      {all.map(([what, done, where]) => (
        <div key={what} className="card bg-base-100 border border-base-300 p-3">
          <dt className="font-medium text-sm">{what}</dt>
          <dd className="text-sm">
            {done} <span className="block text-xs opacity-70">{where}</span>
            {what === 'Folder names as tags' && unfinished ? (
              <span className="flex flex-wrap items-center gap-2 mt-1">
                {run.busy === '' ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => void driver.proceed()}
                  >
                    Continue
                  </button>
                ) : (
                  <span className="text-xs">Working on it now.</span>
                )}
                {run.problem ? <span role="alert">{run.problem}</span> : null}
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SetupView({
  transport,
  onLeave,
}: {
  transport: PaletteTransport;
  /** Finish later, or finished: go to Find. */
  onLeave: () => void;
}) {
  const [state, setState] = useState<SetupState>();
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const pending = useRef<(() => Promise<void>) | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    alive.current = true;
    transport
      .send('setup.state', {})
      // A finished setup opened again starts from the beginning.
      .then((s) => alive.current && setState(s.status === 'done' ? { ...s, step: 0 } : s))
      .catch(() => alive.current && setFailed(true));
    return () => {
      alive.current = false;
    };
  }, [transport]);

  const step = state ? Math.min(state.step, SUMMARY) : undefined;
  useEffect(() => {
    if (step !== undefined) heading.current?.focus();
  }, [step]);

  const save = useCallback(
    (patch: Patch) => {
      setState((old) => {
        if (!old) return old;
        const { tidy, ...rest } = patch;
        const next: SetupState = { ...old, ...rest };
        if (tidy === null) delete next.tidy;
        else if (tidy) next.tidy = tidy;
        return next;
      });
      // A step that could not be remembered is not worth stopping the person for.
      void transport.send('setup.save', patch).catch(() => undefined);
    },
    [transport]
  );

  if (failed) {
    return (
      <div className="p-6 max-w-3xl mx-auto" role="alert">
        Could not read the setup from the extension.
      </div>
    );
  }
  if (!state || step === undefined) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <span className="loading loading-spinner" role="img" aria-label="Loading setup" />
      </div>
    );
  }

  const current = SETUP_STEPS[step];
  const id = (current?.id ?? 'done') as StepId | 'done';
  const summary = step === SUMMARY;
  /** Ticks made on this step are not lost by leaving it: they are applied first. */
  const after = (then: () => void) => {
    if (adding) return;
    const add = pending.current;
    if (!add) {
      then();
      return;
    }
    setAdding(true);
    void add().then(() => {
      if (!alive.current) return;
      setAdding(false);
      then();
    });
  };
  const go = (to: number) => after(() => save({ step: to, status: 'active' }));
  /** The banner on the next screen reads this, so it is written down first. */
  const leave = (patch: Patch) =>
    void transport
      .send('setup.save', patch)
      .catch(() => undefined)
      .then(onLeave);
  const finish = () => leave({ step: 0, status: 'done' });
  const next = () => (summary ? finish() : go(step + 1));

  return (
    <div className="p-6 max-w-3xl mx-auto grid gap-4" data-testid="setup-view">
      <div className="grid gap-1">
        <p className="text-sm opacity-70" aria-live="polite">
          {summary ? 'Set up Tagged · done' : `Set up Tagged · step ${step + 1} of ${SUMMARY}`}
        </p>
        <progress
          className="progress progress-primary w-full"
          aria-label="Setup progress"
          value={Math.min(step + 1, SUMMARY)}
          max={SUMMARY}
        />
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">
          {current?.title ?? 'What was done, and where it is'}
        </h1>
      </div>

      <FolderTagsProgress transport={transport} paused />

      {id === 'have' ? <WhatYouHave transport={transport} /> : null}
      {id === 'bookmarks' ? <Bookmarks transport={transport} pending={pending} /> : null}
      {id === 'tabs' ? <Tabs transport={transport} state={state} save={save} /> : null}
      {id === 'import' ? (
        <>
          <p className="text-sm">
            Bring in saved tabs from OneTab, Toby, Session Buddy, Tabox or a list of addresses. Skip
            this if there is nothing to bring.
          </p>
          <ImportersCard transport={transport} hideTitle />
        </>
      ) : null}
      {id === 'try' ? <TryIt transport={transport} /> : null}
      {id === 'done' ? <Summary transport={transport} state={state} /> : null}
      {id === 'shelf' ? (
        <WelcomeCard transport={transport} title="" decline="Leave it off" onDone={next} />
      ) : null}

      <nav className="flex flex-wrap items-center gap-2" aria-label="Setup steps">
        <button
          type="button"
          className="btn btn-sm"
          disabled={step === 0}
          onClick={() => go(step - 1)}
        >
          Back
        </button>
        {/* On the Shelf step the card's two buttons are the choice. */}
        {id === 'shelf' ? null : (
          <button type="button" {...busyButton(adding, 'btn btn-sm btn-primary')} onClick={next}>
            {summary ? 'Finish' : 'Next'}
          </button>
        )}
        {summary ? null : (
          <button
            type="button"
            className="btn btn-sm btn-ghost ml-auto"
            onClick={() => after(() => leave({ step, status: 'active' }))}
          >
            Finish later
          </button>
        )}
      </nav>
      <p className="text-xs opacity-70">
        Every step is optional. Run this again any time from Settings.
      </p>
    </div>
  );
}
