// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from '../runtime-client';
import { NextApp as Frame, isReloadError } from './next';
import { placeAt } from './places';

// Loaded once before, so that the first test does not wait for all of them.
beforeAll(() => import('./small').then(() => undefined));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function makeTransport(impl?: (op: string, args: unknown) => Promise<unknown>): PaletteTransport {
  return {
    send: vi.fn((op: string, args: unknown) =>
      impl ? impl(op, args) : Promise.resolve({})
    ) as unknown as PaletteTransport['send'],
  };
}

/** As the entries start it: only the full page has addresses. */
const NextApp = (props: ComponentProps<typeof Frame>) => (
  <Frame {...props} placeAt={props.surface === 'full-tab' ? placeAt : undefined} />
);

describe('four-tab NextApp frame (tags-wj8e)', () => {
  it.each([
    'popover',
    'popup',
    'full-tab',
  ] as const)('shows the four tabs with no Home button on %s and Tabs returns to the clean first screen', async (surface) => {
    const transport = makeTransport();
    render(<NextApp surface={surface} transport={transport} onUseOld={async () => undefined} />);

    const nav = screen.getByRole('navigation', { name: 'Tagged views' });
    expect(nav).toBeTruthy();
    for (const label of ['Tabs', 'Tags', 'Workspaces', 'Site']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: /home/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Tags' }));
    // With no tags, the empty list has the same button once it has loaded.
    expect((await screen.findAllByRole('button', { name: 'New tag' })).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tabs' }));
    expect(await screen.findByRole('textbox', { name: 'Search tabs' })).toBeTruthy();
  });

  it('closes sub-screens before closing the dialog on Escape', async () => {
    const transport = makeTransport();
    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: 'Shortcuts' }));
    expect(screen.getByRole('heading', { name: 'Shortcuts' })).toBeTruthy();
    expect(screen.getAllByText(/⌥T|Alt\+T/).length).toBeGreaterThan(0);

    // Escape that ends a Japanese or Chinese word is not for the dialog.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
      fireEvent.keyDown(window, { key: 'Escape', keyCode: 229 });
    });
    expect(screen.getByRole('heading', { name: 'Shortcuts' })).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByRole('heading', { name: 'Shortcuts' })).toBeNull();
    expect(transport.send).not.toHaveBeenCalledWith('popover.close', expect.anything());

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('stays open when what was clicked is replaced at once, and closes on a click beside it', async () => {
    const transport = makeTransport();
    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);
    const row = await screen.findByRole('textbox', { name: 'Search tabs' });
    // Chrome lets the interface redraw between two listeners of one click.
    document.body.addEventListener('click', () => row.remove(), { once: true });
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(row.isConnected).toBe(false);
    expect(transport.send).not.toHaveBeenCalledWith('popover.close', expect.anything());
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    });
    expect(transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('opens the full page gate for restricted dialog settings and sends full.open on one press', async () => {
    const transport = makeTransport();
    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: /Private sites/ }));
    expect(screen.getByRole('heading', { name: 'Private sites' })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open the full page' }));
    });
    expect(transport.send).toHaveBeenCalledWith('full.open', { spot: 'private-sites' });
    expect(transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('shows a reload message instead of "Press Esc again" after extension reload', async () => {
    expect(isReloadError(new Error('Extension context invalidated.'))).toBe(true);
    expect(isReloadError(new Error('Receiving end does not exist.'))).toBe(true);
    expect(isReloadError(new Error('temporary glitch'))).toBe(false);

    const transport = makeTransport(() =>
      Promise.reject(new Error('Extension context invalidated.'))
    );
    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/updated or reloaded/i);
    expect(alert.textContent).not.toMatch(/press esc again/i);
  });

  it('closes the dialog when the host page steals keyboard focus', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const transport = makeTransport();
    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);

    await act(async () => {
      fireEvent.blur(window);
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(transport.send).toHaveBeenCalledWith('popover.close', { reopen: true });
  });
});

describe('settings and History in the frame', () => {
  const show = (
    surface: 'popover' | 'full-tab',
    answers: Record<string, unknown> = {},
    onUseOld = vi.fn(async () => undefined)
  ) => {
    const transport = makeTransport(async (op) => answers[op] ?? {});
    const view = render(<NextApp surface={surface} transport={transport} onUseOld={onUseOld} />);
    return { transport, onUseOld, view };
  };
  const key = (code: string, more = {}, target: Element | Window = window) =>
    act(async () => {
      fireEvent.keyDown(target, { code, key: code.replace('Key', '').toLowerCase(), ...more });
    });
  const mod = /mac/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  afterEach(() => {
    window.location.hash = '';
  });

  it('Escape clears what is ticked first, and only then closes the dialog', async () => {
    const page = (id: number) => ({
      kind: 'tab',
      site: 'a.example',
      workspaceIds: [],
      lastUsed: 1,
      id: `tab:${id}`,
      key: `https://a.example/${id}`,
      url: `https://a.example/${id}`,
      title: `Page ${id}`,
      open: true,
      tabId: id,
      windowId: 1,
      index: id,
      tags: [],
    });
    const list = { open: [page(1), page(2)], saved: [], tagSlots: [], windows: [], tagColors: {} };
    const transport = makeTransport(async (op) => (op === 'tabs.list' ? list : {}));
    render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);
    await screen.findByText('Page 1');
    const search = screen.getByRole('textbox', { name: 'Search tabs' });
    // Ticking more than once: whoever listens again last must not decide who goes first.
    await act(async () => {
      fireEvent.keyDown(search, { key: 'å', code: 'KeyA', altKey: true });
    });
    expect(screen.getByRole('toolbar', { name: 'Actions for selected pages' })).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(search, { key: 'Escape' });
    });
    expect(screen.queryByRole('toolbar', { name: 'Actions for selected pages' })).toBeNull();
    expect(transport.send).not.toHaveBeenCalledWith('popover.close', expect.anything());
    await act(async () => {
      fireEvent.keyDown(search, { key: 'Escape' });
    });
    expect(transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('Escape goes from one settings screen to the list, then out, then closes', async () => {
    const { transport } = show('popover');
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Colors/ }));
    expect(screen.getByRole('heading', { name: 'Colors' })).toBeTruthy();
    await key('Escape', { key: 'Escape' });
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    await key('Escape', { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull();
    expect(transport.send).not.toHaveBeenCalledWith('popover.close', expect.anything());
    await key('Escape', { key: 'Escape' });
    expect(transport.send).toHaveBeenCalledWith('popover.close', {});
  });

  it('Escape puts the kept theme back after trying another', async () => {
    const { view } = show('popover', { 'settings.get': { look: { theme: 'nord', tint: true } } });
    const theme = () => view.container.querySelector('main')?.dataset.themeId;
    await waitFor(() => expect(theme()).toBe('nord'));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Colors/ }));
    fireEvent.focus(screen.getByRole('button', { name: 'Dracula' }));
    expect(theme()).toBe('dracula');
    await key('Escape', { key: 'Escape' });
    expect(theme()).toBe('nord');
  });

  it.each([
    'History',
    'Shortcuts',
  ])('%s opened from Settings goes back to Settings', async (name) => {
    show('popover', { 'history.list': { entries: [] } });
    for (const leave of ['back', 'escape']) {
      if (leave === 'back') fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      const row = { name: new RegExp(`^${name}.+`) };
      fireEvent.click(await screen.findByRole('button', row));
      await screen.findByRole('heading', { name });
      if (leave === 'escape') await key('Escape', { key: 'Escape' });
      else fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    }
  });

  it('⌥H opens History', async () => {
    show('popover', { 'history.list': { entries: [] } });
    await key('KeyH', { altKey: true });
    expect(await screen.findByRole('heading', { name: 'History' })).toBeTruthy();
  });

  it('⌘Z undoes the latest step, but in a field with text it is the typing', async () => {
    const step = { id: 's', at: 1, label: 'Closed A', status: 'done', parts: [] };
    const { transport } = show('popover', {
      'history.list': { entries: [step] },
      'history.undo': { ok: true, status: 'undone', notes: [] },
    });
    const field = document.createElement('input');
    field.value = 'half a word';
    document.body.append(field);
    await key('KeyZ', mod, field);
    expect(transport.send).not.toHaveBeenCalledWith('history.undo', expect.anything());
    field.remove();
    await key('KeyZ', mod);
    expect(await screen.findByText('Undone: Closed A')).toBeTruthy();
  });

  it('the full page opens at the place it was sent to, also a second time', async () => {
    window.location.hash = '#settings?spot=habits';
    show('full-tab', {
      'duplicates.get': {
        settings: { action: 'flag', match: 'exact' },
        noTwins: { installed: false, dedupeEnabled: false },
      },
      'groups.settings.get': { settings: { workspaceOpen: 'group', suspendCollapsed: 'off' } },
    });
    const there = () => screen.findByRole('heading', { name: 'Duplicates, groups and snooze' });
    await there();
    fireEvent.click(screen.getByRole('button', { name: 'Tabs' }));
    expect(window.location.hash).not.toContain('spot');
    await act(async () => {
      window.location.hash = '#settings?spot=habits';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await there();
  });

  it('an address of the old interface opens its new place, once', async () => {
    window.location.hash = '#settings';
    show('full-tab');
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(window.location.hash).toBe('');
    await act(async () => {
      window.location.hash = '#workspaces';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull();
    const tab = screen.getByRole('button', { name: 'Workspaces' });
    expect(tab.getAttribute('aria-current')).toBe('page');
  });

  it('the leaf shows only in low power, and leads to its settings', async () => {
    show('popover');
    await act(async () => undefined);
    expect(screen.queryByRole('button', { name: 'Low power is on' })).toBeNull();
    cleanup();
    show('popover', { 'performance.status': { lowPower: { on: true } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Low power is on' }));
    expect(await screen.findByRole('heading', { name: 'Memory and low power' })).toBeTruthy();
  });

  it('a new install opens the setup, and an unfinished one is offered at the end of Settings', async () => {
    window.location.hash = '#setup';
    show('full-tab');
    expect(await screen.findByRole('heading', { name: 'Setup' })).toBeTruthy();
    cleanup();
    window.location.hash = '';
    show('full-tab', { 'setup.state': { step: 2, status: 'active' } });
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('button', { name: /^Finish setup\s*Step 3 of 6/ })).toBeTruthy();
  });
});

describe('sent to a website’s rules from the dialog', () => {
  it.each(['private-sites', 'stored-data'])('%s opens the Site tab, not Settings', async (spot) => {
    window.location.hash = `#settings?spot=${spot}`;
    render(
      <NextApp
        surface="full-tab"
        transport={makeTransport(() => new Promise(() => undefined))}
        onUseOld={async () => undefined}
      />
    );
    expect(await screen.findByText('Loading…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Site' }).getAttribute('aria-current')).toBe('page');
    expect(spot && window.location.hash).not.toContain('spot');
  });

  it('shows the address bar’s search, also when the full page was already open', async () => {
    const transport = makeTransport();
    window.location.hash = '#search?q=a%20%26%20b';
    render(<NextApp surface="full-tab" transport={transport} onUseOld={async () => undefined} />);
    const box = async () =>
      (await screen.findByRole('textbox', { name: 'Search tabs' })) as HTMLInputElement;
    await waitFor(async () => expect((await box()).value).toBe('a & b'));
    fireEvent.click(screen.getByRole('button', { name: 'Site' }));
    await act(async () => {
      window.location.hash = '#search?q=second';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(async () => expect((await box()).value).toBe('second'));
    window.location.hash = '';
  });
});
