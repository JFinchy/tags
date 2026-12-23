// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalmSettings } from './CalmSettings';
import { PausedBanner } from './PausedBanner';
import type { PaletteTransport } from './runtime-client';

vi.mock('wxt/browser', () => ({ browser: {} }));
afterEach(cleanup);

const ext = (name: string, paused: boolean) => ({
  id: name,
  name,
  enabled: !paused,
  picked: true,
  paused,
});

function transport(state: { granted: boolean; paused: number; extensions: unknown[] }) {
  const send = vi.fn(async (op: string) => {
    if (op === 'calm.resume') Object.assign(state, { paused: 0, extensions: [] });
    return structuredClone(state);
  });
  return { send, t: { send } as unknown as PaletteTransport };
}

describe('the paused extensions banner', () => {
  it('lists what is paused and turns it back on', async () => {
    const { t, send } = transport({
      granted: true,
      paused: 2,
      extensions: [ext('Blocker', true), ext('Vault', true), ext('Other', false)],
    });
    render(<PausedBanner transport={t} />);
    const banner = await screen.findByTestId('paused-extensions');
    expect(banner.textContent).toContain('Paused by low power: Blocker, Vault.');
    fireEvent.click(screen.getByRole('button', { name: 'Turn back on now' }));
    expect(send).toHaveBeenCalledWith('calm.resume', {});
    await waitFor(() => expect(screen.queryByTestId('paused-extensions')).toBeNull());
  });

  it('says where to turn them on when Tagged no longer can', async () => {
    const { t } = transport({ granted: false, paused: 1, extensions: [] });
    render(<PausedBanner transport={t} />);
    const banner = await screen.findByTestId('paused-extensions');
    expect(banner.textContent).toContain('chrome://extensions');
    expect(screen.queryByRole('button', { name: 'Turn back on now' })).toBeNull();
  });

  it('is absent when nothing is paused', async () => {
    const { t, send } = transport({ granted: true, paused: 0, extensions: [ext('A', false)] });
    render(<PausedBanner transport={t} />);
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(screen.queryByTestId('paused-extensions')).toBeNull();
  });
});

describe('before extension pausing is turned on', () => {
  it('says they stay off if Tagged is removed or turned off', () => {
    render(
      <CalmSettings
        transport={transport({ granted: false, paused: 0, extensions: [] }).t}
        settings={{ lightenPages: false, pauseExtensions: false }}
        save={async () => undefined}
        permissions={{ contains: async () => false, request: async () => true }}
      />
    );
    expect(
      screen.getByText(
        /If you remove or turn off Tagged while extensions are paused, they stay off until you turn them on in chrome:\/\/extensions\./
      )
    ).toBeTruthy();
  });
});
