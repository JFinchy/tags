import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { type FullSpot, spotOf, withoutSpot } from '../../background/full-spots';
import { matchActionKey } from '../../domain/commands/catalog';
import { getDefaultExtensionTransport, type PaletteTransport } from '../runtime-client';
import type { PaletteSurface } from '../TaggedApp';
import { useClickGuard } from '../useClickGuard';
import { useFocusGuard } from '../useFocusGuard';
import { flipLatest } from './history/latest';
import { Icon } from './icons';
import { MessageBar } from './parts';
import { useKeyboardFocusRing } from './parts/use-keyboard-focus';
import { ShortcutsScreen } from './ShortcutsScreen';
import type { PageScreens, ScreenId } from './settings/kit';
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
const SiteScreen = lazy(() => import('./site/SiteScreen').then((m) => ({ default: m.SiteScreen })));
const TabsScreen = lazy(() => import('./tabs/TabsScreen').then((m) => ({ default: m.TabsScreen })));

/** The settings screen a full-page address names (`#settings?spot=github`). */
const SPOT_SCREEN: Partial<Record<FullSpot, ScreenId>> = {
  ai: 'ai',
  backup: 'data',
  bookmarks: 'find',
  counts: 'find',
  developer: 'developer',
  export: 'data',
  extensions: 'power',
  github: 'github',
  habits: 'habits',
  import: 'data',
  learned: 'learned',
  reset: 'data',
  'saved-pages': 'health',
  setup: 'setup',
  'search-model': 'find',
  'tag-titles': 'tags',
  tidy: 'tidy',
};

type SubScreen =
  | { kind: 'none' }
  | { kind: 'shortcuts' | 'history'; inSettings?: boolean }
  | { kind: 'settings'; screen?: ScreenId };

/** Full-page addresses that are about one website. */
const SITE_SPOTS: Partial<Record<FullSpot, SiteTab>> = {
  addresses: 'paths',
  'private-sites': 'rules',
  'stored-data': 'rules',
  'test-users': 'users',
};
const siteTabAt = (hash: string): SiteTab | undefined => {
  const spot = spotOf(hash);
  return spot && SITE_SPOTS[spot];
};

/** Where Back and Escape lead: what was opened from Settings goes back there. */
const outOf = (sub: SubScreen): SubScreen =>
  (sub.kind === 'settings' ? sub.screen : 'inSettings' in sub && sub.inSettings)
    ? { kind: 'settings' }
    : { kind: 'none' };

function screenAt(hash: string): SubScreen {
  const spot = spotOf(hash);
  // A new install opens the full page at `#setup`.
  const screen = hash === '#setup' ? 'setup' : spot && SPOT_SCREEN[spot];
  return screen ? { kind: 'settings', screen } : { kind: 'none' };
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
}

/** Four-tab frame for the new interface (`tags-wj8e`). */
export function NextApp({
  surface,
  onUseOld,
  transport = getDefaultExtensionTransport(),
  theme,
  pageScreens,
}: NextAppProps) {
  const [look, setLook] = useLook(transport);
  const lowPower = useLoad(transport, 'performance.status', ['settings']).value?.lowPower?.on;
  const [preview, setPreview] = useState<ThemeId>();
  const activeTheme = useNextTheme(preview ?? theme ?? look?.theme);
  const [siteTab, setSiteTab] = useState(() =>
    surface === 'full-tab' ? siteTabAt(window.location.hash) : undefined
  );
  const [view, setView] = useState<NextView>(siteTab ? 'site' : 'tabs');
  const [subScreen, setSubScreen] = useState<SubScreen>(() =>
    surface === 'full-tab' ? screenAt(window.location.hash) : { kind: 'none' }
  );
  const [said, setSaid] = useState('');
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

  // The full page is sent to a new place while it is already open.
  useEffect(() => {
    if (surface !== 'full-tab') return;
    const onHash = () => {
      const { hash } = window.location;
      const next = screenAt(hash);
      const tab = siteTabAt(hash);
      if (tab) {
        setSiteTab(tab);
        setView('site');
      } else if (next.kind === 'none') return;
      setSubScreen(next);
      // Used up: being sent to the same place again must count as a change.
      window.history.replaceState(null, '', withoutSpot(hash) || '#');
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [surface]);

  const flip = useCallback(
    (back: boolean) => {
      flipLatest(transport, back).then(setSaid, () => setProblem('That did not work.'));
    },
    [transport]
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
  }, [closeDialog, flip, goTabs, isDialog, openFullSpot, platform, subScreen, surface]);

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
        {lowPower ? (
          <button
            type="button"
            className="icon low"
            data-part="icon-button"
            aria-label="Low power is on"
            title="Low power is on"
            onClick={() => setSubScreen({ kind: 'settings', screen: 'power' })}
          >
            <Icon name="leaf" />
          </button>
        ) : null}
        <button
          type="button"
          className="icon"
          data-part="icon-button"
          aria-label="Shortcuts"
          title="Shortcuts (?)"
          aria-expanded={subScreen.kind === 'shortcuts'}
          onClick={() =>
            setSubScreen((prev) =>
              prev.kind === 'shortcuts' ? { kind: 'none' } : { kind: 'shortcuts' }
            )
          }
        >
          ?
        </button>
        {surface !== 'full-tab' ? (
          <button
            type="button"
            className="icon"
            data-part="icon-button"
            aria-label="Open as a full page"
            title="Open as a full page"
            onClick={() => void openFullSpot('news').catch(() => undefined)}
          >
            <Icon name="grow" />
          </button>
        ) : null}
        <button
          type="button"
          className="icon"
          data-part="icon-button"
          aria-label="Settings"
          title="Settings"
          aria-expanded={subScreen.kind === 'settings'}
          onClick={() =>
            setSubScreen((prev) =>
              prev.kind === 'settings' ? { kind: 'none' } : { kind: 'settings' }
            )
          }
        >
          <Icon name="gear" />
        </button>
        {isDialog ? (
          <button
            type="button"
            className="icon"
            data-part="icon-button"
            aria-label="Close"
            title="Close (Esc)"
            onClick={() => void closeDialog(false)}
          >
            <Icon name="x" />
          </button>
        ) : null}
      </nav>

      <div className="full-body">
        {subScreen.kind === 'shortcuts' ? (
          <ShortcutsScreen platform={platform} onBack={() => setSubScreen(outOf(subScreen))} />
        ) : subScreen.kind === 'history' ? (
          <Suspense>
            <HistoryScreen transport={transport} onBack={() => setSubScreen(outOf(subScreen))} />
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
        ) : view === 'tabs' ? (
          <Suspense>
            <TabsScreen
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
              onOpenShortcuts={() => setSubScreen({ kind: 'shortcuts' })}
              onOpenSettings={() => setSubScreen({ kind: 'settings' })}
              onCloseDialog={() => closeDialog(false)}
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
              <button type="button" className="btn" data-part="button" onClick={handleUseOld}>
                Use the old interface
              </button>
            </div>
          </section>
        )}
      </div>

      {said ? (
        <div className="said-bar">
          <MessageBar message={said} onDismiss={() => setSaid('')} />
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
