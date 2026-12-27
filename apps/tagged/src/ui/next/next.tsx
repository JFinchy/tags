import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { FullSpot } from '../../background/full-spots';
import { matchActionKey } from '../../domain/commands/catalog';
import type { ActiveWorkspaceState } from '../../domain/workspaces/switch';
import { getDefaultExtensionTransport, type PaletteTransport } from '../runtime-client';
import type { PaletteSurface } from '../TaggedApp';
import { useClickGuard } from '../useClickGuard';
import { useFocusGuard } from '../useFocusGuard';
import { flipLatest } from './history/latest';
import { Icon } from './icons';
import { NewsLine } from './news/NewsLine';
import { Button, MessageBar } from './parts';
import { useKeyboardFocusRing } from './parts/use-keyboard-focus';
import { ShortcutsScreen } from './ShortcutsScreen';
import { type PageScreens, type ScreenId, undoStep } from './settings/kit';
import type { SiteTab } from './site/SiteScreen';
import type { ThemeId } from './themes/catalog';
import { useLook } from './themes/use-look';
import { useNextTheme } from './themes/use-theme';
import { useLoad } from './use-rpc';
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
const AskScreen = lazy(() => import('./ask/AskScreen').then((m) => ({ default: m.AskScreen })));
const SiteScreen = lazy(() => import('./site/SiteScreen').then((m) => ({ default: m.SiteScreen })));
const TabsScreen = lazy(() => import('./tabs/TabsScreen').then((m) => ({ default: m.TabsScreen })));
const TagsScreen = lazy(() => import('./tags/TagsScreen').then((m) => ({ default: m.TagsScreen })));
const WorkspacesScreen = lazy(() =>
  import('./workspaces/WorkspacesScreen').then((m) => ({ default: m.WorkspacesScreen }))
);

type SubScreen =
  | { kind: 'none' }
  | { kind: 'shortcuts' | 'history'; inSettings?: boolean }
  | { kind: 'ask'; text: string }
  | { kind: 'settings'; screen?: ScreenId };

/** Where an address of the full page leads (`places.ts`). */
export interface Place {
  view?: NextView;
  site?: SiteTab;
  sub?: SubScreen;
  /** The address of the list it stands for. */
  hash?: string;
}

/** Where Back and Escape lead: what was opened from Settings goes back there. */
const outOf = (sub: SubScreen): SubScreen =>
  (sub.kind === 'settings' ? sub.screen : 'inSettings' in sub && sub.inSettings)
    ? { kind: 'settings' }
    : { kind: 'none' };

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
  const [switchWarn, setSwitchWarn] = useState<{ id: string; name: string; summary: string }>();
  const [preview, setPreview] = useState<ThemeId>();
  const activeTheme = useNextTheme(preview ?? theme ?? look?.theme);
  /** A search from the address bar starts the list anew. */
  const [visit, setVisit] = useState(0);
  const [first] = useState(() => placeAt?.(window.location.hash));
  const [siteTab, setSiteTab] = useState(first?.site);
  const [view, setView] = useState<NextView>(first?.view ?? (siteTab ? 'site' : 'tabs'));
  const [subScreen, setSubScreen] = useState<SubScreen>(first?.sub ?? { kind: 'none' });
  const [said, say] = useState<{ text: string; step?: string | undefined }>({ text: '' });
  const setSaid = useCallback((text: string) => say({ text }), []);
  const [problem, setProblem] = useState('');
  const back = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLElement>(null);

  const isDialog = surface === 'popover';
  const platform: 'mac' | 'other' =
    typeof navigator !== 'undefined' &&
    !/mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
      ? 'other'
      : 'mac';

  const closeDialog = useCallback(
    async (reopen = false) => {
      try {
        await transport.send('popover.close', reopen ? { reopen: true } : {});
      } catch (err) {
        setProblem(
          isReloadError(err)
            ? 'Tagged updated or reloaded — close or refresh this tab to continue.'
            : 'Could not close. Press Esc again to retry.'
        );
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
            ? 'Tagged updated or reloaded — close or refresh this tab to continue.'
            : 'Could not open the full page. Try again or use the toolbar icon.'
        );
        throw err;
      }
    },
    [closeDialog, isDialog, transport]
  );

  const goTabs = useCallback(() => {
    setView('tabs');
    setSubScreen({ kind: 'none' });
    setProblem('');
  }, []);

  // The dialog and the popup focus the search input inside TabsScreen on mount.
  useEffect(() => {
    if (surface !== 'full-tab') back.current?.focus();
  }, [surface]);

  // Show focus rings only while navigating by keyboard (`tags-bknm`).
  useKeyboardFocusRing(box);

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
    setSubScreen(place.sub ?? { kind: 'none' });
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
  const goNews = (where: FullSpot | 'tags') => {
    const place = where === 'tags' ? { view: where } : placeAt?.(`#?spot=${where}`);
    if (place) goPlace(place);
    else void openFullSpot(where as FullSpot).catch(() => undefined);
  };

  const takeBack = (id: string) => {
    setSaid('');
    void undoStep(transport, id)?.().then(
      (text) => setSaid(String(text)),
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
      const target = event.target as HTMLElement | null;
      const fieldFocused =
        target !== null &&
        ((target instanceof HTMLInputElement && !/^(checkbox|file)$/.test(target.type)) ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (event.key === 'Escape') {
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

      if (!fieldFocused && event.key === '?') {
        event.preventDefault();
        setSubScreen((prev) =>
          prev.kind === 'shortcuts' ? { kind: 'none' } : { kind: 'shortcuts' }
        );
        return;
      }

      const redo = event.code === 'KeyZ' && event.shiftKey && !event.altKey;
      if (redo && !fieldFocused && (platform === 'mac' ? event.metaKey : event.ctrlKey)) {
        event.preventDefault();
        flip(false);
        return;
      }

      // In a field with text, ⌘Z undoes the typing.
      const fieldEmpty = fieldFocused && (target as HTMLInputElement).value === '';
      const action = matchActionKey(event, { platform, fieldFocused, fieldEmpty });
      if (event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey && !fieldFocused) {
        const digitMatch = /^Digit([1-9])$/.exec(event.code);
        if (digitMatch) {
          const targetWs = wsListLoaded.value?.workspaces?.[Number(digitMatch[1]) - 1];
          if (targetWs) {
            event.preventDefault();
            void handleSwitchWorkspace(targetWs.id, targetWs.name);
            return;
          }
        }
      }
      if (event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey && !fieldFocused) {
        if (event.code === 'BracketLeft' || event.code === 'BracketRight') {
          event.preventDefault();
          const curIdx = VIEWS.findIndex(([id]) => id === view);
          const step = event.code === 'BracketRight' ? 1 : -1;
          const nextView = VIEWS[(curIdx + step + VIEWS.length) % VIEWS.length]![0];
          setView(nextView);
          setSubScreen({ kind: 'none' });
          setProblem('');
          return;
        }
      }
      if (action?.id === 'open-palette') {
        event.preventDefault();
        goTabs();
      } else if (action?.id === 'undo-last') {
        event.preventDefault();
        flip(true);
      } else if (action?.id === 'open-history') {
        event.preventDefault();
        setSubScreen({ kind: 'history' });
      } else if (action?.id === 'open-tagged-tab' && surface !== 'full-tab') {
        event.preventDefault();
        void openFullSpot('news').catch(() => undefined);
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
    goTabs,
    handleSwitchWorkspace,
    isDialog,
    openFullSpot,
    platform,
    subScreen,
    surface,
    view,
    wsListLoaded.value?.workspaces,
  ]);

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
            aria-current={subScreen.kind === 'none' && view === id ? 'page' : undefined}
            onClick={() => {
              if (id === 'tabs') goTabs();
              else {
                if (view !== id) setSiteTab(undefined);
                setView(id);
                setSubScreen({ kind: 'none' });
                setProblem('');
              }
            }}
          >
            {label}
          </button>
        ))}
        <span className="right" />
        {activeWs ? (
          <span className={`ws-mood c-${activeWs.color}`} data-part="ws-mood">
            {activeWs.emoji ? <span aria-hidden="true">{activeWs.emoji}</span> : null}
            <span>{activeWs.name}</span>
            <button
              type="button"
              className="ws-mood-x"
              aria-label="Leave this workspace"
              title="Leave this workspace"
              onClick={() =>
                void transport
                  .send('workspaces.leave', {})
                  .then(() => {
                    setActiveWsOverride(null);
                    setSaid(`Left ${activeWs.name}.`);
                    void activeWsLoaded.load();
                  })
                  .catch(() => setProblem('Could not leave workspace.'))
              }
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
          onClick={() =>
            setSubScreen((prev) =>
              prev.kind === 'shortcuts' ? { kind: 'none' } : { kind: 'shortcuts' }
            )
          }
        >
          ?
        </BarButton>
        {surface !== 'full-tab' ? (
          <BarButton
            label="Open as a full page"
            onClick={() => void openFullSpot('news').catch(() => undefined)}
          >
            <Icon name="grow" />
          </BarButton>
        ) : null}
        <BarButton
          label="Settings"
          open={subScreen.kind === 'settings'}
          onClick={() =>
            setSubScreen((prev) =>
              prev.kind === 'settings' ? { kind: 'none' } : { kind: 'settings' }
            )
          }
        >
          <Icon name="gear" />
        </BarButton>
        {isDialog ? (
          <BarButton label="Close" title="Close (Esc)" onClick={() => void closeDialog(false)}>
            <Icon name="x" />
          </BarButton>
        ) : null}
      </nav>

      <div className="full-body">
        {subScreen.kind === 'shortcuts' ? (
          <ShortcutsScreen platform={platform} onBack={() => setSubScreen(outOf(subScreen))} />
        ) : subScreen.kind === 'history' ? (
          <Suspense>
            <HistoryScreen transport={transport} onBack={() => setSubScreen(outOf(subScreen))} />
          </Suspense>
        ) : subScreen.kind === 'ask' ? (
          <Suspense>
            <AskScreen
              transport={transport}
              start={subScreen.text}
              onBack={() => setSubScreen({ kind: 'none' })}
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
              onBack={() => setSubScreen({ kind: 'none' })}
              onHistory={() => setSubScreen({ kind: 'history', inSettings: true })}
              onShortcuts={() => setSubScreen({ kind: 'shortcuts', inSettings: true })}
              onSite={(tab) => {
                if (tab) setSiteTab(tab);
                setView('site');
                setSubScreen({ kind: 'none' });
              }}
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
            <WorkspacesScreen
              transport={transport}
              activeWorkspace={activeWs}
              onActiveChange={(ws) => setActiveWsOverride(ws ?? null)}
              onSaid={setSaid}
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
              onSite={(tab) => {
                if (tab) setSiteTab(tab);
                setView('site');
                setSubScreen({ kind: 'none' });
              }}
              loadPages={pageScreens}
              news={
                <NewsLine
                  transport={transport}
                  onGo={goNews}
                  onSaid={(text, step) => say({ text, step })}
                />
              }
              onAsk={(text) => setSubScreen({ kind: 'ask', text })}
              onOpenShortcuts={() => setSubScreen({ kind: 'shortcuts' })}
              onOpenSettings={() => setSubScreen({ kind: 'settings' })}
              onCloseDialog={() => closeDialog(false)}
              onSwitchWorkspace={handleSwitchWorkspace}
              onSaid={setSaid}
              onProblem={setProblem}
            />
          </Suspense>
        ) : (
          <section className="panel" data-part="panel" aria-label={view}>
            <div className="panel-head" data-part="panel-head">
              <h1 data-part="panel-title">{VIEWS.find(([id]) => id === view)?.[1] ?? 'Tabs'}</h1>
            </div>
            <p className="soft">This view arrives in a later UI milestone.</p>
            <div className="panel-actions">
              <Button onClick={handleUseOld}>Use the old interface</Button>
            </div>
          </section>
        )}
      </div>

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
      {said.text ? (
        <div className="said-bar">
          <MessageBar
            message={said.text}
            onUndo={said.step ? () => takeBack(said.step as string) : undefined}
            onDismiss={() => setSaid('')}
          />
        </div>
      ) : null}
      {problem ? (
        <div className="said bad" data-part="message" role="alert">
          {problem}
        </div>
      ) : null}
    </main>
  );
}
