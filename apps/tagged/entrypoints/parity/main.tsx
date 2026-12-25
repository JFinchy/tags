import { createRoot } from 'react-dom/client';
import { createParityHost } from '@/src/testing/parity-host';
import { NextApp } from '@/src/ui/next/next';

const params = new URLSearchParams(window.location.search);
const size = (params.get('size') ?? 'dialog') as 'dialog' | 'page' | 'narrow';
const theme = params.get('theme') === 'light' ? 'light' : 'dark';
const stub = params.get('stub') === '1';
const planted = params.get('planted') === '1';

document.documentElement.dataset.theme = theme;
document.documentElement.dataset.paritySize = size;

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
  const host = await createParityHost();
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  const surface = size === 'page' ? 'full-tab' : 'popover';
  createRoot(rootEl).render(
    stub ? (
      <ParityStub plantedMistake={planted} />
    ) : (
      <NextApp surface={surface} transport={host.transport} onUseOld={async () => undefined} />
    )
  );
  rootEl.dataset.parityReady = '1';
}

void mount();
