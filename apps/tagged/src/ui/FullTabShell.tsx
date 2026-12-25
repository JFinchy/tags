import { useEffect, useRef, useState } from 'react';
import { type FullSpot, spotOf, withoutSpot } from '../background/full-spots';
import { FolderTagsProgress } from './FolderTagsPanel';
import { MergedView } from './MergedView';
import { NoticeBanner } from './NoticeBanner';
import { OffersBanner } from './OffersBanner';
import { PausedBanner } from './PausedBanner';
import { PerformanceView } from './PerformanceView';
import { ReadingView } from './ReadingView';
import { getDefaultExtensionTransport, type PaletteTransport } from './runtime-client';
import { SettingsView } from './SettingsView';
import { SetupBanner } from './SetupBanner';
import { SetupView } from './SetupView';
import { ShelfView } from './ShelfView';
import { SitesView } from './SitesView';
import { SnapshotsView } from './SnapshotsView';
import { SnoozedView } from './SnoozedView';
import { TaggedApp } from './TaggedApp';
import { TagsView } from './TagsView';
import { TidyView } from './TidyView';
import { WorkspacesView } from './WorkspacesView';

type Route =
  | 'search'
  | 'shelf'
  | 'reading'
  | 'performance'
  | 'snoozed'
  | 'snapshots'
  | 'sites'
  | 'tags'
  | 'workspaces'
  | 'tidy'
  | 'merged'
  | 'settings'
  | 'setup';

const TAB_LABEL = {
  search: 'Find',
  reading: 'Reading',
  shelf: 'Shelf',
  performance: 'Performance',
  snoozed: 'Snoozed',
  snapshots: 'Snapshots',
  sites: 'Sites',
  tags: 'Tags',
  workspaces: 'Workspaces',
  tidy: 'Tidy',
  settings: 'Settings',
} as const;

export function routeOf(rawHash: string): Route {
  const hash = withoutSpot(rawHash);
  if (hash === '#shelf') return 'shelf';
  if (hash === '#reading') return 'reading';
  if (hash === '#performance') return 'performance';
  if (hash === '#snoozed') return 'snoozed';
  if (hash === '#snapshots') return 'snapshots';
  if (hash === '#sites' || hash.startsWith('#sites?')) return 'sites';
  if (hash === '#workspaces') return 'workspaces';
  if (hash === '#tags') return 'tags';
  if (hash === '#tidy') return 'tidy';
  if (hash === '#merged') return 'merged';
  if (hash === '#settings') return 'settings';
  // `#welcome` was the first-run card; the setup replaced it.
  if (hash === '#setup' || hash === '#welcome') return 'setup';
  return 'search';
}

/** The pattern of `#sites?add=<pattern>` (the palette's "Add site rule"), or undefined. */
export function sitePatternOf(hash: string): string | undefined {
  const m = /^#sites\?(.*)$/.exec(hash);
  if (!m) return undefined;
  const add = new URLSearchParams(m[1]).get('add') ?? '';
  return add && add.length <= 300 ? add : undefined;
}

/** The text of `#search?q=...` (the omnibox fallback), or '' for any other hash. */
export function queryOf(hash: string): string {
  const m = /^#search\?(.*)$/.exec(hash);
  if (!m) return '';
  const q = new URLSearchParams(m[1]).get('q') ?? '';
  return q.length > 500 ? q.slice(0, 500) : q;
}

/**
 * The full tab (`tagged.html`): the Find view (the palette; `#search?q=...` pre-fills it), the
 * Shelf view (`#shelf`), Settings (`#settings`) and the setup (`#setup`). The hash is the route, so the palette's "Open Shelf" command and
 * the install handler can both point at a view with a plain URL.
 */
export function FullTabShell({ transport }: { transport?: PaletteTransport }) {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.hash));
  const [spot, setSpot] = useState<FullSpot | undefined>(() => spotOf(window.location.hash));
  const [find, setFind] = useState(() => ({ q: queryOf(window.location.hash), n: 0 }));
  const [shared] = useState(() => transport ?? getDefaultExtensionTransport());

  const tabs = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onHash = () => {
      setRoute(routeOf(window.location.hash));
      setSpot(spotOf(window.location.hash));
      // A new `#search?q=` (the omnibox re-aiming this tab) remounts the Find view with the text.
      setFind((old) => {
        const q = queryOf(window.location.hash);
        return q === old.q && !q ? old : { q, n: old.n + 1 };
      });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (next: Route) => {
    window.location.hash = next === 'search' ? '' : `#${next}`;
    setRoute(next);
    setSpot(undefined);
  };

  return (
    <div data-spot={spot}>
      <div
        ref={tabs}
        className="tabs tabs-border px-6 pt-3"
        role="tablist"
        aria-label="Tagged views"
      >
        {(
          [
            'search',
            'reading',
            'shelf',
            'performance',
            'snoozed',
            'snapshots',
            'sites',
            'tags',
            'workspaces',
            'tidy',
            'settings',
          ] as const
        ).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={route === id}
            className={`tab ${route === id ? 'tab-active' : ''}`}
            onClick={() => go(id)}
          >
            {TAB_LABEL[id]}
          </button>
        ))}
      </div>
      <NoticeBanner transport={shared} />
      <OffersBanner transport={shared} />
      <PausedBanner transport={shared} />
      {route === 'setup' ? null : <SetupBanner transport={shared} onResume={() => go('setup')} />}
      {route === 'setup' ? null : (
        <div className="max-w-3xl mx-auto px-6">
          <FolderTagsProgress transport={shared} />
        </div>
      )}
      {route === 'reading' ? <ReadingView transport={shared} /> : null}
      {route === 'shelf' ? <ShelfView transport={shared} /> : null}
      {route === 'performance' ? <PerformanceView transport={shared} /> : null}
      {route === 'snoozed' ? <SnoozedView transport={shared} /> : null}
      {route === 'snapshots' ? <SnapshotsView transport={shared} /> : null}
      {route === 'sites' ? (
        <SitesView transport={shared} initialPattern={sitePatternOf(window.location.hash)} />
      ) : null}
      {route === 'tags' ? <TagsView transport={shared} /> : null}
      {route === 'workspaces' ? <WorkspacesView transport={shared} /> : null}
      {route === 'tidy' ? <TidyView transport={shared} /> : null}
      {route === 'merged' ? <MergedView transport={shared} /> : null}
      {route === 'settings' ? <SettingsView transport={shared} /> : null}
      {route === 'setup' ? (
        <SetupView
          transport={shared}
          onLeave={() => {
            go('search');
            // The setup's button is gone: leave focus on the view it went to, not on nothing.
            tabs.current?.querySelector('button')?.focus();
          }}
        />
      ) : null}
      {route === 'search' ? (
        <TaggedApp key={find.n} transport={shared} initialQuery={find.q} />
      ) : null}
    </div>
  );
}
