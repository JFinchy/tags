import { type ReactNode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createParityHost } from '@/src/testing/parity-host';
import { NextApp } from '@/src/ui/next/next';
import { placeAt } from '@/src/ui/next/places';

const params = new URLSearchParams(window.location.search);
const size = (params.get('size') ?? 'dialog') as 'dialog' | 'page' | 'narrow';
const theme = params.get('theme') === 'light' ? 'light' : 'dark';
const stub = params.get('stub') === '1';
const planted = params.get('planted') === '1';

document.documentElement.dataset.theme = theme;
document.documentElement.dataset.paritySize = size;

function ReadyMark({ rootEl, children }: { rootEl: HTMLElement; children: ReactNode }) {
  useEffect(() => {
    rootEl.dataset.parityReady = '1';
    return () => {
      delete rootEl.dataset.parityReady;
    };
  }, [rootEl]);
  return children;
}

function ParityStub({ plantedMistake }: { plantedMistake: boolean }) {
  return (
    <main
      className={`tagged-next ${size === 'page' ? 'tagged-next-full-tab' : 'tagged-next-popover'}`}
      data-part="stub-root"
      style={{
        padding: plantedMistake ? '18px' : '16px',
        fontSize: '14px',
        borderRadius: '10px',
      }}
    >
      <div data-part="stub-title">
        {plantedMistake ? 'Fix login redirect loop!' : 'Fix login redirect loop'}
      </div>
      <span data-part="stub-tag" data-tip="Work">
        work
      </span>
    </main>
  );
}

async function mount() {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  const surface = size === 'page' ? 'full-tab' : 'popover';
  // Parts that load when first opened: in before the page counts as ready, so nothing is measured
  // while one is still on its way.
  await Promise.all([
    import('@/src/ui/next/tabs/TabsScreen'),
    import('@/src/ui/next/tags/TagsScreen'),
    import('@/src/ui/next/workspaces/WorkspacesScreen'),
    import('@/src/ui/next/history/HistoryScreen'),
    import('@/src/ui/next/settings/SettingsScreen'),
    import('@/src/ui/next/site/SiteScreen'),
    ...(size === 'page' ? [import('@/src/ui/next/settings/page')] : []),
  ]);
  const host = await createParityHost({ surface, given: params.get('given') ?? undefined });
  createRoot(rootEl).render(
    <ReadyMark rootEl={rootEl}>
      {stub ? (
        <ParityStub plantedMistake={planted} />
      ) : (
        <NextApp
          surface={surface}
          theme={theme}
          placeAt={size === 'page' ? placeAt : undefined}
          transport={host.transport}
          onUseOld={async () => undefined}
          pageScreens={() => import('@/src/ui/next/settings/page').then((m) => m.pages)}
        />
      )}
    </ReadyMark>
  );
}

void mount();
