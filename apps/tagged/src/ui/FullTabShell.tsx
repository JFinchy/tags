import { useEffect, useState } from 'react';
import { getDefaultExtensionTransport, type PaletteTransport } from './runtime-client';
import { ShelfView, WelcomeCard } from './ShelfView';
import { TaggedApp } from './TaggedApp';

type Route = 'search' | 'shelf' | 'welcome';

export function routeOf(hash: string): Route {
  if (hash === '#shelf') return 'shelf';
  if (hash === '#welcome') return 'welcome';
  return 'search';
}

/**
 * The full tab (`tagged.html`): the palette (search), the Shelf view (`#shelf`) and the
 * first-run card (`#welcome`). The hash is the route, so the palette's "Open Shelf" command and
 * the install handler can both point at a view with a plain URL.
 */
export function FullTabShell({ transport }: { transport?: PaletteTransport }) {
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.hash));
  const [shared] = useState(() => transport ?? getDefaultExtensionTransport());

  useEffect(() => {
    const onHash = () => setRoute(routeOf(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (next: Route) => {
    window.location.hash = next === 'search' ? '' : `#${next}`;
    setRoute(next);
  };

  return (
    <>
      <div className="tabs tabs-border px-6 pt-3" role="tablist" aria-label="Tagged views">
        {(['search', 'shelf'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={route === id}
            className={`tab ${route === id ? 'tab-active' : ''}`}
            onClick={() => go(id)}
          >
            {id === 'search' ? 'Search' : 'Shelf'}
          </button>
        ))}
      </div>
      {route === 'shelf' ? <ShelfView transport={shared} /> : null}
      {route === 'welcome' ? <WelcomeCard transport={shared} onDone={() => go('search')} /> : null}
      {route === 'search' ? <TaggedApp transport={shared} /> : null}
    </>
  );
}
