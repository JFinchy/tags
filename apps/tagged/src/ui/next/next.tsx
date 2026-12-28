import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { FullSpot } from '../../background/full-spots';
import { matchActionKey } from '../../domain/commands/catalog';
import type { ActiveWorkspaceState } from '../../domain/workspaces/switch';
import { getDefaultExtensionTransport, type PaletteTransport } from '../runtime-client';
import type { PaletteSurface } from '../TaggedApp';
import { useClickGuard } from '../useClickGuard';
import { useFocusGuard } from '../useFocusGuard';
import { BeenCard } from './been/BeenCard';
import type { DayDone } from './day/EndScreen';
import { flipLatest } from './history/latest';
import { Icon } from './icons';
import { NewsLine } from './news/NewsLine';
import { Button, MessageBar } from './parts';
import { useKeyboardFocusRing } from './parts/use-keyboard-focus';
import { type Choice, lastChoice, whatHappened } from './presenting/choice';
import { Held, StopPresenting } from './presenting/Held';
import { QuoteOffer } from './quotes/QuoteOffer';
import { detectPlatform, ShortcutsScreen } from './ShortcutsScreen';
import { type PageScreens, type ScreenId, undoStep } from './settings/kit';
import type { SiteTab } from './site/SiteScreen';
import type { TagTarget } from './tabs/TabsScreen';
import type { ThemeId } from './themes/catalog';
import { useLook } from './themes/use-look';
import { useNextTheme } from './themes/use-theme';
import { useKeptFocus } from './use-kept-focus';
import { useLoad } from './use-rpc';
import { useKeyTip } from './week/use-key-tip';
import './next.css';

// Tailwind must not read this folder (assets/tailwind.css). tests/dialog.test.ts looks for this
// class in the old stylesheet: [--ui-next-canary:1]

export type NextView = 'tabs' | 'tags' | 'spaces' | 'site';

const VIEWS: ReadonlyArray<readonly [NextView, string]> = [
  ['tabs', 'Tabs'],
  ['tags', 'Tags'],
  ['spaces', 'Workspaces'],
  ['site', 'Site'],
];

// Loaded when first opened: the frame itself stays small.
const HistoryScreen = lazy(() =>
  import('./history/HistoryScreen').then((m) => ({ default: m.HistoryScreen }))
);
const SettingsScreen = lazy(() =>
  import('./settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen }))
);
const AskScreen = lazy(() => import('./small').then((m) => ({ default: m.AskScreen })));
const WeekScreen = lazy(() => import('./small').then((m) => ({ default: m.WeekScreen })));
const SiteScreen = lazy(() => import('./site/SiteScreen').then((m) => ({ default: m.SiteScreen })));
const PickupCard = lazy(() => import('./small').then((m) => ({ default: m.PickupCard })));
const PresentScreen = lazy(() => import('./small').then((m) => ({ default: m.PresentScreen })));
const AboutScreen = lazy(() => import('./small').then((m) => ({ default: m.AboutScreen })));
const StepsScreen = lazy(() => import('./small').then((m) => ({ default: m.StepsScreen })));
const EndScreen = lazy(() => import('./small').then((m) => ({ default: m.EndScreen })));
const TodayScreen = lazy(() => import('./small').then((m) => ({ default: m.TodayScreen })));
const TabsScreen = lazy(() => import('./tabs/TabsScreen').then((m) => ({ default: m.TabsScreen })));
const TagsScreen = lazy(() => import('./tags/TagsScreen').then((m) => ({ default: m.TagsScreen })));
const WorkspacesScreen = lazy(() =>
  import('./workspaces/WorkspacesScreen').then((m) => ({ default: m.WorkspacesScreen }))
);

type SubScreen =
  | { kind: 'none' }
  | { kind: 'shortcuts' | 'history' | 'week'; inSettings?: boolean }
  | { kind: 'present' | 'today' }
  | { kind: 'day'; done?: DayDone; inSettings?: boolean }
  | { kind: 'about'; url?: string | undefined }
  | { kind: 'steps'; id: string }
  | { kind: 'ask'; text: string }
  | { kind: 'settings'; screen?: ScreenId };

const NONE: SubScreen = { kind: 'none' };

/** Where an address of the full page leads (`places.ts`). */
export interface Place {
  view?: NextView;
  site?: SiteTab;
  sub?: SubScreen;
  /** The address of the list it stands for. */
  hash?: string;
}

/** The settings that name no page, site or habit. The worker answers nothing for the others. */
const SHOWN_SETTINGS: ReadonlySet<ScreenId | undefined> = new Set([
  undefined,
  'look',
  'habits',
  'tags',
  'idle',
  'power',
]);
/** Screens left out while presenting. */
const isHeld = (sub: SubScreen, view: NextView): boolean =>
  sub.kind === 'none'
    ? view === 'site'
    : sub.kind === 'history' ||
      sub.kind === 'week' ||
      sub.kind === 'ask' ||
      sub.kind === 'about' ||
      sub.kind === 'steps' ||
      sub.kind === 'today' ||
      sub.kind === 'day' ||
      (sub.kind === 'settings' && !SHOWN_SETTINGS.has(sub.screen));

/** Where Back and Escape lead: what was opened from Settings goes back there. */
const outOf = (sub: SubScreen): SubScreen =>
  (sub.kind === 'settings' ? sub.screen : 'inSettings' in sub && sub.inSettings)
    ? { kind: 'settings' }
    : NONE;

function BarButton({
  label,
  title = label,
  low,
  open,
  ...rest
}: {
  label: string;
  title?: string;
  low?: boolean;
  open?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={low ? 'icon low' : 'icon'}
      data-part="icon-button"
      aria-label={label}
      title={title}
      aria-expanded={open}
      {...rest}
    />
  );
}

const RELOADED = 'Tagged updated or reloaded — close or refresh this tab to continue.';
const RELOAD_PATTERN =
  /Extension context invalidated|Receiving end does not exist|message port closed/i;

export function isReloadError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return RELOAD_PATTERN.test(message);
}

interface NextAppProps {
  surface: PaletteSurface;
  /** Turns the switch off and shows the old interface; rejects when that cannot be saved. */
  onUseOld: () => Promise<void>;
  transport?: PaletteTransport;
  /** Optional stored theme id; when absent/unknown, follows the system light/dark preference. */
  theme?: string;
  /** Settings the dialog may not load: passed by the full page and the popup only. */
  pageScreens?: () => Promise<PageScreens>;
  /** What an address means: passed by the full page, the only place that has one. */
  placeAt?: ((hash: string) => Place | undefined) | undefined;
}

/** Four-tab frame for the new interface (`tags-wj8e`). */
export function NextApp({
  surface,
  onUseOld,
  transport = getDefaultExtensionTransport(),
  theme,
  pageScreens,
  placeAt,
}: NextAppProps) {
  const [look, setLook] = useLook(transport);
  const lowPower = useLoad(transport, 'performance.status', ['settings']).value?.lowPower?.on;
  const activeWsLoaded = useLoad(transport, 'workspaces.active', ['tabs', 'saved', 'history'], {});
  const [activeWsOverride, setActiveWsOverride] = useState<ActiveWorkspaceState | null | undefined>(
    undefined
  );
  // Reset any optimistic override whenever the worker's active workspace reloads (e.g. after ⌘Z Undo).
  useEffect(() => {
    if (activeWsLoaded.value !== undefined) setActiveWsOverride(undefined);
  }, [activeWsLoaded.value]);
  const activeWs: ActiveWorkspaceState | undefined =
    activeWsOverride === null
      ? undefined
      : (activeWsOverride ?? activeWsLoaded.value?.active ?? undefined);
  const wsListLoaded = useLoad(transport, 'workspaces.list', ['saved', 'history'], {});
  const presentingLoaded = useLoad(transport, 'presenting.get', ['settings']);
  const presenting = presentingLoaded.value;
  /** The number of a workspace that was asked for, until the list and Presenting are read. */
  const [wsNumber, setWsNumber] = useState<number>();
  const [switchWarn, setSwitchWarn] = useState<{ id: string; name: string; summary: string }>();
  const [preview, setPreview] = useState<ThemeId>();
  const leaveWorkspace = () =>
    void transport
      .send('workspaces.leave', {})
      .then(() => {
        setActiveWsOverride(null);
        setSaid(activeWs ? `Left ${activeWs.name}.` : 'Left the workspace.');
        void activeWsLoaded.load();
      })
      .catch(() => setProblem('Could not leave workspace.'));
  const activeTheme = useNextTheme(preview ?? theme ?? look?.theme);
  /** A search from the address bar starts the list anew. */
  const [visit, setVisit] = useState(0);
  const [first] = useState(() => placeAt?.(window.location.hash));
  const [siteTab, setSiteTab] = useState(first?.site);
  const [view, setView] = useState<NextView>(first?.view ?? (siteTab ? 'site' : 'tabs'));
  const [subScreen, setSubScreen] = useState<SubScreen>(first?.sub ?? NONE);
  const [said, say] = useState<{ text: string; step?: string | undefined }>({ text: '' });
  /** The workspace that was just made: Workspaces goes to it. */
  const [madeSpace, setMadeSpace] = useState<string>();
  /** A new object each time: the same page can be asked for again. */
  const [peekAt, setPeekAt] = useState<{ tabId: number }>();
  const peeked = useCallback(() => setPeekAt(undefined), []);
  /** The selection that was answered already: it is not offered twice. */
  const [quoted, setQuoted] = useState<string>();
  /** A screen of the Tabs view is in front of its list. */
  const [inside, setInside] = useState(false);
  const setSaid = useCallback((text: string, step?: string) => say({ text, step }), []);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLElement>(null);
  const learn = useKeyTip(transport, box, said);

  const isDialog = surface === 'popover';
  const platform = detectPlatform();

  const closeDialog = useCallback(
    async (reopen = false) => {
      try {
        await transport.send('popover.close', reopen ? { reopen: true } : {});
      } catch (err) {
        setProblem(isReloadError(err) ? RELOADED : 'Could not close. Press Esc again to retry.');
      }
    },
    [transport]
  );

  const openFullSpot = useCallback(
    async (spot: FullSpot) => {
      try {
        await transport.send('full.open', { spot });
        if (isDialog) await closeDialog(false);
      } catch (err) {
        setProblem(
          isReloadError(err)
            ? RELOADED
            : 'Could not open the full page. Try again or use the toolbar icon.'
        );
      }
    },
    [closeDialog, isDialog, transport]
  );

  const flipScreen = useCallback(
    (kind: 'shortcuts' | 'settings') =>
      setSubScreen((prev) => ({ kind: prev.kind === kind ? 'none' : kind })),
    []
  );

  const openWeek = useCallback(() => setSubScreen({ kind: 'week' }), []);
  const goTabs = useCallback(() => {
    setView('tabs');
    setSubScreen(NONE);
    setProblem('');
  }, []);

  // Show focus rings only while navigating by keyboard (`tags-bknm`).
  useKeyboardFocusRing(box);
  useKeptFocus(box);

  // Guard focus and clicks inside the website iframe so the host page cannot hijack input.
  useFocusGuard(isDialog, (early) => {
    void closeDialog(early);
  });
  useClickGuard(isDialog, box, () => {
    setProblem(
      'Something on this page is covering Tagged, so that click was ignored. Use the keyboard or the toolbar button instead.'
    );
  });

  const goPlace = useCallback((place: Place) => {
    if (place.site) setSiteTab(place.site);
    if (place.site || place.view) setView(place.view ?? 'site');
    if (place.hash) {
      setView('tabs');
      setVisit((n) => n + 1);
    }
    setSubScreen(place.sub ?? NONE);
    setProblem('');
  }, []);

  // The full page is sent to a new place while it is already open.
  useEffect(() => {
    if (!placeAt) return;
    const onHash = () => {
      const place = placeAt(window.location.hash);
      if (!place) return;
      // Used up: being sent to the same place again must count as a change.
      window.history.replaceState(null, '', place.hash ?? '#');
      goPlace(place);
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [goPlace, placeAt]);

  /** Where the line for news leads. The dialog has none of these places itself. */
  const goNews = (where: FullSpot | 'tags' | 'week' | 'day') => {
    if (where === 'week' || where === 'day') return setSubScreen({ kind: where });
    const place = where === 'tags' ? { view: where } : placeAt?.(`#?spot=${where}`);
    if (place) goPlace(place);
    else void openFullSpot(where as FullSpot);
  };

  /** What was undone may have been an answer to the line for news: it is asked again. */
  const [undone, setUndone] = useState(0);
  const takeBack = (id: string) => {
    setSaid('');
    void undoStep(transport, id)?.().then(
      (text) => {
        setSaid(String(text));
        setUndone((n) => n + 1);
      },
      () => setProblem('That did not work.')
    );
  };

  const handleSwitchWorkspace = useCallback(
    async (wsId: string, wsName: string) => {
      try {
        const res = await transport.send('workspaces.switch', { id: wsId });
        if (res.status === 'warn') {
          setSwitchWarn({ id: wsId, name: wsName, summary: res.summary });
        } else {
          setSwitchWarn(undefined);
          if (res.status === 'switched') setActiveWsOverride(res.active);
          setSaid(res.summary);
          void activeWsLoaded.load();
        }
      } catch {
        setProblem('Could not switch workspace.');
      }
    },
    [activeWsLoaded, setSaid, transport]
  );
  const workspaces = wsListLoaded.value?.workspaces;
  const wsUnread = wsListLoaded.failed || presentingLoaded.failed;
  useEffect(() => {
    if (wsNumber === undefined) return;
    const known = workspaces && presenting;
    if (!known && !wsUnread) return;
    setWsNumber(undefined);
    if (!known) return setProblem('Could not switch workspace.');
    // Its number would give away how many are hidden, or lead to another one.
    if (presenting.on) return setSaid('While you present, choose a workspace by name.');
    const target = workspaces[wsNumber - 1];
    if (target) void handleSwitchWorkspace(target.id, target.name);
  }, [handleSwitchWorkspace, presenting, setSaid, workspaces, wsNumber, wsUnread]);

  // Opened with the key for tagging: straight to the tags of the page behind.
  const [tagNow, setTagNow] = useState<TagTarget>();
  useEffect(() => {
    // The dialog's address says so; the popup has to ask.
    if (surface === 'full-tab') return;
    if (isDialog && new URLSearchParams(window.location.search).get('mode') !== 'tag') return;
    let alive = true;
    transport.send('palette.query', { input: '' }).then(
      ({ popoverContext: asked }) => {
        if (!alive || asked?.mode !== 'tag') return;
        const { target, refusal } = asked;
        if (target) setTagNow({ url: target.url, title: target.title, tags: target.tagNames });
        else setProblem(refusal ?? 'This page cannot be tagged.');
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [isDialog, surface, transport]);

  const tagTaken = useCallback(() => setTagNow(undefined), []);

  const turning = useRef(false);
  const startedHere = useRef(false);
  /** Starts with a choice, or stops. Nothing (`undefined`) while another press is at work. */
  const present = useCallback(
    async (choice: Choice | { on: false }) => {
      if (turning.current) return undefined;
      turning.current = true;
      try {
        const next = await transport.send('presenting.set', choice);
        // Before anything is drawn again: these name workspaces.
        await Promise.all([activeWsLoaded.load(), wsListLoaded.load()]);
        presentingLoaded.set(next);
        setSwitchWarn(undefined);
        setTagNow(undefined);
        setProblem('');
        startedHere.current = next.on;
        setSaid(whatHappened(next));
        return true;
      } catch {
        return false;
      } finally {
        turning.current = false;
      }
    },
    [activeWsLoaded, presentingLoaded, setSaid, transport, wsListLoaded]
  );
  // Also when it was started in another window: what was said here may name a page.
  useEffect(() => {
    if (!presenting?.on || startedHere.current) return;
    say({ text: '' });
    setSwitchWarn(undefined);
  }, [presenting?.on]);
  const startPresenting = async (choice: Choice) => {
    const done = await present(choice);
    if (done) goTabs();
    else if (done === false) setProblem('Could not start presenting. Nothing is hidden.');
  };
  const stopPresenting = useCallback(async () => {
    const done = await present({ on: false });
    if (done) goTabs();
    else if (done === false) setProblem('Could not stop presenting. Try again.');
  }, [goTabs, present]);
  /** The key: stops, or starts the same way as last time. The first time, it asks. */
  const flipPresenting = useCallback(async () => {
    const now = await transport.send('presenting.get', {}).catch(() => undefined);
    if (!now) return setProblem('Tagged did not answer. Try again.');
    if (now.on) return stopPresenting();
    const same = lastChoice(now);
    // A workspace of the last choice may be gone by now.
    const done = same ? await present(same) : false;
    if (done) goTabs();
    else if (done === false) setSubScreen({ kind: 'present' });
  }, [goTabs, present, stopPresenting, transport]);

  /** The steps of a workspace, or the page of one step. */
  const goSteps = useCallback(
    (id: string, step?: string) => {
      if (step === undefined) return setSubScreen({ kind: 'steps', id });
      transport.send('project.open', { id, step }).then(
        ({ ok, summary }) => {
          if (!ok) say({ text: summary });
          else if (isDialog) void closeDialog(false);
        },
        () => setProblem('Could not open that page.')
      );
    },
    [closeDialog, isDialog, transport]
  );

  const flip = useCallback(
    (back: boolean) => {
      flipLatest(transport, back).then(setSaid, () => setProblem('That did not work.'));
    },
    [setSaid, transport]
  );

  // Escape order: one settings screen -> all settings -> closed -> dialog. Outside click closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // These keys belong to the word being composed (Japanese, Chinese).
      if (event.isComposing || event.keyCode === 229) return;
      const { altKey, code, ctrlKey, key, metaKey, shiftKey } = event;
      const target = event.target as HTMLElement | null;
      const fieldFocused =
        target !== null &&
        ((target instanceof HTMLInputElement && !/^(checkbox|file)$/.test(target.type)) ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (key === 'Escape') {
        if (subScreen.kind !== 'none') {
          event.preventDefault();
          setSubScreen(outOf(subScreen));
          return;
        }
        if (isDialog) {
          event.preventDefault();
          void closeDialog(false);
        }
        return;
      }

      if (!fieldFocused && key === '?') {
        event.preventDefault();
        flipScreen('shortcuts');
        return;
      }

      const redo = code === 'KeyZ' && shiftKey && !altKey;
      if (redo && !fieldFocused && (platform === 'mac' ? metaKey : ctrlKey)) {
        event.preventDefault();
        flip(false);
        return;
      }

      // In a field with text, ⌘Z undoes the typing.
      const fieldEmpty = fieldFocused && (target as HTMLInputElement).value === '';
      // Another screen would take what is being written with it. The search box is not writing.
      const writing = fieldFocused && !target?.closest('[data-part="search-input"]');
      const matched = matchActionKey(event, { platform, fieldFocused, fieldEmpty });
      const action = writing && matched?.id !== 'undo-last' ? undefined : matched;
      const option = altKey && !metaKey && !ctrlKey && !writing;
      if (option && shiftKey) {
        const digitMatch = /^Digit([1-9])$/.exec(code);
        if (digitMatch) {
          event.preventDefault();
          setWsNumber(Number(digitMatch[1]));
          return;
        }
      }
      if (option && !shiftKey) {
        if (code === 'BracketLeft' || code === 'BracketRight') {
          event.preventDefault();
          const curIdx = VIEWS.findIndex(([id]) => id === view);
          const step = code === 'BracketRight' ? 1 : -1;
          const nextView = VIEWS[(curIdx + step + VIEWS.length) % VIEWS.length]![0];
          setView(nextView);
          setSubScreen({ kind: 'none' });
          setProblem('');
          return;
        }
      }
      const id = action?.id;
      if (id === 'open-palette') {
        event.preventDefault();
        goTabs();
      } else if (id === 'undo-last') {
        event.preventDefault();
        flip(true);
      } else if (id === 'open-history') {
        event.preventDefault();
        setSubScreen({ kind: 'history' });
      } else if (id === 'present') {
        event.preventDefault();
        void flipPresenting();
      } else if (id === 'about') {
        // The list knows which row is meant, and opens it itself.
        if (view === 'tabs' && subScreen.kind === 'none') return;
        event.preventDefault();
        setSubScreen({ kind: 'about' });
      } else if (id === 'open-tagged-tab' && surface !== 'full-tab') {
        event.preventDefault();
        void openFullSpot('news');
      }
    };
    const onClick = (event: MouseEvent) => {
      if (isDialog && !box.current?.contains(event.target as Node)) {
        void closeDialog(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    // First in line: after the click has been handled, what was clicked may be off the screen.
    if (isDialog) window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (isDialog) window.removeEventListener('click', onClick, true);
    };
  }, [
    closeDialog,
    flip,
    flipPresenting,
    flipScreen,
    goTabs,
    isDialog,
    openFullSpot,
    platform,
    subScreen,
    surface,
    view,
  ]);

  const goSite = (tab?: SiteTab) => {
    if (tab) setSiteTab(tab);
    setView('site');
    setSubScreen(NONE);
  };

  const pickup = (otherwise?: ReactNode) => (
    <Suspense fallback={otherwise}>
      <PickupCard
        transport={transport}
        at={activeWs?.id}
        onSaid={(text, step) => say({ text, step })}
      >
        {otherwise}
      </PickupCard>
    </Suspense>
  );

  const handleUseOld = () => {
    onUseOld().catch(() => setProblem('Could not switch back. Try again.'));
  };

  return (
    <main
      ref={box}
      role={isDialog ? 'dialog' : undefined}
      aria-label="Tagged"
      data-part={surface === 'full-tab' ? 'page' : 'dialog'}
      className={`tagged-next tagged-next-${surface}`}
      data-theme={activeTheme.scheme}
      data-theme-id={activeTheme.themeId}
      data-ws-color={activeWs && look?.tint !== false ? activeWs.color : undefined}
    >
      <nav className="full-nav" data-part="nav" aria-label="Tagged views">
        {VIEWS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className="nav"
            data-part="nav-tab"
            aria-current={
              subScreen.kind === 'none' && view === id && !(id === 'tabs' && inside)
                ? 'page'
                : undefined
            }
            onClick={() => {
              if (id === 'tabs') goTabs();
              else {
                if (view !== id) setSiteTab(undefined);
                setView(id);
                setSubScreen(NONE);
                setProblem('');
              }
            }}
          >
            {label}
          </button>
        ))}
        <span className="right" />
        {presenting?.on ? (
          <button
            type="button"
            className="live"
            title={`Stop presenting (${platform === 'mac' ? '⌥K' : 'Alt+K'})`}
            onClick={() => void stopPresenting()}
          >
            Presenting
          </button>
        ) : null}
        {activeWs && !(view === 'tabs' && subScreen.kind === 'none' && !inside) ? (
          <span className={`ws-mood c-${activeWs.color}`} data-part="ws-mood">
            {activeWs.emoji ? <span aria-hidden="true">{activeWs.emoji}</span> : null}
            <span>{activeWs.name}</span>
            <button
              type="button"
              className="ws-mood-x"
              aria-label="Leave this workspace"
              title="Leave this workspace"
              onClick={leaveWorkspace}
            >
              <Icon name="x" />
            </button>
          </span>
        ) : null}
        {lowPower ? (
          <BarButton
            low
            label="Low power is on"
            onClick={() => setSubScreen({ kind: 'settings', screen: 'power' })}
          >
            <Icon name="leaf" />
          </BarButton>
        ) : null}
        <BarButton
          label="Shortcuts"
          title="Shortcuts (?)"
          open={subScreen.kind === 'shortcuts'}
          onClick={() => flipScreen('shortcuts')}
        >
          ?
        </BarButton>
        {surface !== 'full-tab' ? (
          <BarButton label="Open as a full page" onClick={() => void openFullSpot('news')}>
            <Icon name="grow" />
          </BarButton>
        ) : null}
        <BarButton
          label="Settings"
          open={subScreen.kind === 'settings'}
          onClick={() => flipScreen('settings')}
        >
          <Icon name="gear" />
        </BarButton>
        {isDialog ? (
          <BarButton label="Close" title="Close (Esc)" onClick={() => void closeDialog(false)}>
            <Icon name="x" />
          </BarButton>
        ) : null}
      </nav>

      <StopPresenting.Provider value={() => void stopPresenting()}>
        {/* A new body each time: no search, selection or preview from before stays on screen. */}
        <div className="full-body" key={presenting?.on ? 'presenting' : 'all'}>
          {presenting?.on && isHeld(subScreen, view) ? (
            <Held
              onBack={() =>
                subScreen.kind === 'settings' ? setSubScreen(outOf(subScreen)) : goTabs()
              }
            />
          ) : subScreen.kind === 'present' ? (
            <Suspense>
              <PresentScreen
                transport={transport}
                state={presenting}
                onStart={(choice) => void startPresenting(choice)}
                onBack={() => setSubScreen(outOf(subScreen))}
              />
            </Suspense>
          ) : subScreen.kind === 'today' ? (
            <Suspense>
              <TodayScreen transport={transport} onBack={() => setSubScreen(outOf(subScreen))} />
            </Suspense>
          ) : subScreen.kind === 'day' ? (
            <Suspense>
              <EndScreen
                transport={transport}
                done={subScreen.done}
                onBack={() => setSubScreen(outOf(subScreen))}
                onHome={(text = '') => {
                  goTabs();
                  setSaid(text);
                }}
              />
            </Suspense>
          ) : subScreen.kind === 'shortcuts' ? (
            <ShortcutsScreen
              transport={transport}
              platform={platform}
              onBack={() => setSubScreen(outOf(subScreen))}
            />
          ) : subScreen.kind === 'history' ? (
            <Suspense>
              <HistoryScreen transport={transport} onBack={() => setSubScreen(outOf(subScreen))} />
            </Suspense>
          ) : subScreen.kind === 'week' ? (
            <Suspense>
              <WeekScreen
                transport={transport}
                onBack={() => setSubScreen(outOf(subScreen))}
                onOpened={() => {
                  if (isDialog) void closeDialog(false);
                }}
                onSaid={setSaid}
              />
            </Suspense>
          ) : subScreen.kind === 'ask' ? (
            <Suspense>
              <AskScreen
                transport={transport}
                start={subScreen.text}
                onBack={() => setSubScreen(NONE)}
                onDone={({ text, step, close }) => {
                  if (close && isDialog) {
                    void closeDialog(false);
                    return;
                  }
                  goTabs();
                  say({ text, step });
                }}
              />
            </Suspense>
          ) : subScreen.kind === 'about' ? (
            <Suspense>
              <AboutScreen
                key={subScreen.url}
                transport={transport}
                url={subScreen.url}
                onBack={() => setSubScreen(NONE)}
                onGithub={() => setSubScreen({ kind: 'settings', screen: 'github' })}
                onOpened={(text, step) => {
                  goTabs();
                  say({ text, step });
                }}
                onMade={(id, text, step) => {
                  setMadeSpace(id);
                  setView('spaces');
                  setSubScreen(NONE);
                  say({ text, step });
                }}
              />
            </Suspense>
          ) : subScreen.kind === 'steps' ? (
            <Suspense>
              <StepsScreen
                transport={transport}
                id={subScreen.id}
                onBack={() => setSubScreen(NONE)}
                onSaid={(text, step) => say({ text, step })}
                onLeft={() => isDialog && void closeDialog(false)}
                onEnded={goTabs}
              />
            </Suspense>
          ) : subScreen.kind === 'settings' ? (
            <Suspense>
              <SettingsScreen
                surface={surface}
                transport={transport}
                screen={subScreen.screen}
                look={look}
                onLook={setLook}
                onPreview={setPreview}
                onScreen={(screen) => setSubScreen({ kind: 'settings', screen })}
                onBack={() => setSubScreen(NONE)}
                onHistory={() => setSubScreen({ kind: 'history', inSettings: true })}
                onWeek={() => setSubScreen({ kind: 'week', inSettings: true })}
                onShortcuts={() => setSubScreen({ kind: 'shortcuts', inSettings: true })}
                onSite={goSite}
                onDay={() => setSubScreen({ kind: 'day', inSettings: true })}
                onOpenFull={openFullSpot}
                onHome={(text) => {
                  goTabs();
                  setSaid(text);
                }}
                onUseOld={handleUseOld}
                loadPages={pageScreens}
              />
            </Suspense>
          ) : view === 'site' ? (
            <Suspense>
              <SiteScreen
                key={siteTab}
                start={siteTab}
                loadPages={pageScreens}
                transport={transport}
                surface={surface}
                onOpenFull={openFullSpot}
                onOpened={() => {
                  if (isDialog) void closeDialog(false);
                }}
              />
            </Suspense>
          ) : view === 'tags' ? (
            <Suspense>
              <TagsScreen
                transport={transport}
                onGoWorkspaces={() => {
                  setView('spaces');
                  setSubScreen({ kind: 'none' });
                  setProblem('');
                }}
                onSaid={setSaid}
                onProblem={setProblem}
              />
            </Suspense>
          ) : view === 'spaces' ? (
            <Suspense>
              {pickup()}
              <WorkspacesScreen
                transport={transport}
                activeWorkspace={activeWs}
                onSteps={goSteps}
                goTo={madeSpace}
                onActiveChange={(ws) => setActiveWsOverride(ws ?? null)}
                onSaid={(text, step) => say({ text, step })}
                onProblem={setProblem}
              />
            </Suspense>
          ) : view === 'tabs' ? (
            <Suspense>
              <TabsScreen
                key={visit}
                surface={surface}
                transport={transport}
                look={look}
                onLook={setLook}
                onOpenFull={openFullSpot}
                onSite={goSite}
                loadPages={pageScreens}
                news={pickup(
                  <>
                    <QuoteOffer
                      surface={surface}
                      transport={transport}
                      onSaid={setSaid}
                      answered={quoted}
                      onAnswer={setQuoted}
                    />
                    <BeenCard
                      surface={surface}
                      transport={transport}
                      onPeek={(tabId) => setPeekAt({ tabId })}
                    />
                    <NewsLine
                      key={undone}
                      transport={transport}
                      onGo={goNews}
                      onSaid={setSaid}
                      onSteps={goSteps}
                    />
                  </>
                )}
                onAsk={(text) => setSubScreen({ kind: 'ask', text })}
                tagNow={tagNow}
                onTagNow={tagTaken}
                onPresent={(choose) => {
                  if (choose) setSubScreen({ kind: 'present' });
                  else void flipPresenting();
                }}
                onSteps={goSteps}
                onAbout={(url) => setSubScreen({ kind: 'about', url })}
                onDay={(kind) => setSubScreen({ kind })}
                onOpenShortcuts={() => setSubScreen({ kind: 'shortcuts' })}
                onOpenWeek={openWeek}
                onOpenSettings={() => setSubScreen({ kind: 'settings' })}
                onCloseDialog={() => closeDialog(false)}
                onSwitchWorkspace={handleSwitchWorkspace}
                workspace={activeWs}
                onLeaveWorkspace={leaveWorkspace}
                onSaid={setSaid}
                onInside={setInside}
                peekAt={peekAt}
                onPeeked={peeked}
                onProblem={setProblem}
              />
            </Suspense>
          ) : (
            <section className="panel" data-part="panel" aria-label={view}>
              <div data-part="panel-head">
                <h1 data-part="panel-title">{VIEWS.find(([id]) => id === view)?.[1] ?? 'Tabs'}</h1>
              </div>
              <p className="soft">This view arrives in a later UI milestone.</p>
              <Button onClick={handleUseOld}>Use the old interface</Button>
            </section>
          )}
        </div>
      </StopPresenting.Provider>

      {switchWarn ? (
        <div
          className="said"
          data-part="message"
          role="alertdialog"
          aria-label="Switch workspace warning"
        >
          <span>{switchWarn.summary}</span>
          <Button
            variant="go"
            onClick={() =>
              void transport
                .send('workspaces.switch', { id: switchWarn.id, acknowledge: true })
                .then((res) => {
                  setSwitchWarn(undefined);
                  if (res.status === 'switched') setActiveWsOverride(res.active);
                  setSaid(res.summary);
                  void activeWsLoaded.load();
                })
                .catch(() => setProblem('Could not switch workspace.'))
            }
          >
            Switch to {switchWarn.name}
          </Button>
          <Button onClick={() => setSwitchWarn(undefined)}>Cancel</Button>
        </div>
      ) : null}
      <div className="said-bar" aria-live="polite">
        {said.text ? (
          <MessageBar
            message={said.text}
            learn={learn}
            onUndo={said.step ? () => takeBack(said.step as string) : undefined}
            onDismiss={() => setSaid('')}
          />
        ) : null}
      </div>
      {problem ? (
        <div className="said bad" data-part="message" role="alert">
          {problem}
        </div>
      ) : null}
    </main>
  );
}
