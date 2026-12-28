// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from '../../runtime-client';
import { NextApp } from '../next';

const spaces = [
  { id: 'w1', name: 'Client site', color: 'blue', preview: { matched: [1, 2] } },
  { id: 'w2', name: 'Holiday', color: 'red', preview: { matched: [1] } },
];
let state: Record<string, unknown>;
let sent: Array<[string, unknown]>;
let refuse: string[];

const transport: PaletteTransport = {
  send: vi.fn(async (op: string, args: Record<string, unknown>) => {
    sent.push([op, args]);
    if (refuse.includes(op)) throw new Error('refused');
    if (op === 'presenting.get') return state;
    if (op === 'presenting.set') {
      state = args.on ? { hideIds: [], ...args } : { ...state, on: false };
      return state;
    }
    if (op === 'presenting.preview') return { pages: 7, open: 3 };
    if (op === 'workspaces.list') return { workspaces: spaces, tagColors: {}, renames: [] };
    if (op === 'workspaces.active') return {};
    return {};
  }) as unknown as PaletteTransport['send'],
};
const sets = () => sent.filter(([op]) => op === 'presenting.set').map(([, a]) => a);
const key = (init: object) =>
  act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, init);
  });
const optionK = () => key({ key: '˚', code: 'KeyK', altKey: true });
const mark = () => screen.queryByRole('button', { name: 'Presenting' });

const start = (surface: 'popover' | 'popup' | 'full-tab' = 'popup') =>
  render(<NextApp surface={surface} transport={transport} onUseOld={async () => undefined} />);

beforeEach(() => {
  sent = [];
  refuse = [];
  state = { on: false, mode: 'except', hideIds: [] };
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('presenting (tags-70ck)', () => {
  it('asks what to show the first time; after that the key stops and starts the same way', async () => {
    start();
    await optionK();
    expect(await screen.findByText(/7 pages hidden, 3 of them open/)).toBeTruthy();
    expect(sets()).toEqual([]);
    fireEvent.click(screen.getByRole('radio', { name: /Holiday/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start presenting' }));
    await waitFor(() => expect(mark()).toBeTruthy());
    expect(sets()).toEqual([{ on: true, mode: 'only', keepId: 'w2' }]);

    await optionK();
    await waitFor(() => expect(mark()).toBeNull());
    await optionK();
    await waitFor(() => expect(mark()).toBeTruthy());
    expect(sets().slice(1)).toEqual([{ on: false }, { on: true, mode: 'only', keepId: 'w2' }]);
  });

  it('two quick presses are one', async () => {
    state = { on: false, mode: 'only', keepId: 'w1', hideIds: [] };
    start();
    await act(async () => {
      for (let i = 0; i < 2; i += 1) {
        fireEvent.keyDown(document.body, { key: '˚', code: 'KeyK', altKey: true });
      }
    });
    await waitFor(() => expect(mark()).toBeTruthy());
    expect(sets()).toEqual([{ on: true, mode: 'only', keepId: 'w1' }]);
    expect(screen.queryByRole('button', { name: 'Start presenting' })).toBeNull();
  });

  it('asks again when the workspace of the last choice is gone', async () => {
    state = { on: false, mode: 'only', keepId: 'gone', hideIds: [] };
    refuse = ['presenting.set'];
    start();
    await optionK();
    expect(await screen.findByRole('button', { name: 'Start presenting' })).toBeTruthy();
    const first = screen.getByRole<HTMLInputElement>('radio', { name: /Client site/ });
    expect(first.checked).toBe(true);
    // And one that fails to start says that nothing is hidden.
    fireEvent.click(screen.getByRole('button', { name: 'Start presenting' }));
    expect(await screen.findByText(/Nothing is hidden/)).toBeTruthy();
    expect(mark()).toBeNull();
  });

  it('holds back History and Site, and Enter there does not stop it', async () => {
    state = { on: true, mode: 'only', keepId: 'w1', hideIds: [] };
    start();
    await waitFor(() => expect(mark()).toBeTruthy());
    await key({ key: '˙', code: 'KeyH', altKey: true });
    expect(await screen.findByText('Not shown while you present')).toBeTruthy();
    expect(sent.map(([op]) => op)).not.toContain('history.list');
    expect(document.activeElement?.textContent).not.toMatch(/stop/i);
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Site' }));
    expect(await screen.findByText('Not shown while you present')).toBeTruthy();
    expect(sets()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Stop presenting' }));
    await waitFor(() => expect(mark()).toBeNull());
  });

  it('does not say what a number key would have led to', async () => {
    state = { on: true, mode: 'only', keepId: 'w2', hideIds: [] };
    start();
    await waitFor(() => expect(mark()).toBeTruthy());
    (document.activeElement as HTMLElement | null)?.blur();
    await key({ key: '!', code: 'Digit1', altKey: true, shiftKey: true });
    expect(sent.map(([op]) => op)).not.toContain('workspaces.switch');
    expect(screen.getByText(/choose a workspace by name/)).toBeTruthy();
  });
});

describe('the key for tagging the page behind (tags-ozo1)', () => {
  const page = { key: 'tab:1', url: 'https://a.example/x', title: 'Page A', tagNames: ['old'] };
  const opened = (popoverContext: unknown): PaletteTransport => ({
    send: (async (op: string, args: never) =>
      op === 'palette.query'
        ? { results: [], popoverContext }
        : transport.send(op as never, args)) as PaletteTransport['send'],
  });
  const open = (surface: 'popover' | 'popup', context: unknown) =>
    render(
      <NextApp surface={surface} transport={opened(context)} onUseOld={async () => undefined} />
    );

  it('opens Add tags for that page in the dialog and in the popup, once', async () => {
    window.history.replaceState(null, '', '/?mode=tag');
    open('popover', { mode: 'tag', tabId: 1, target: page });
    expect(await screen.findByText('To “Page A”')).toBeTruthy();
    cleanup();

    window.history.replaceState(null, '', '/');
    open('popup', { mode: 'tag', tabId: 1, target: page });
    expect(await screen.findByText('To “Page A”')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tags' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tabs' }));
    expect(await screen.findByRole('textbox', { name: 'Search tabs' })).toBeTruthy();
    expect(screen.queryByText('To “Page A”')).toBeNull();
  });

  it('says why a page cannot be tagged, and opens plainly for the other key', async () => {
    open('popup', { mode: 'tag', tabId: 1, refusal: 'Not from a private window.' });
    expect(await screen.findByText('Not from a private window.')).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/?mode=palette');
    open('popover', { mode: 'palette', tabId: 1, target: page });
    expect(await screen.findByRole('textbox', { name: 'Search tabs' })).toBeTruthy();
    expect(screen.queryByText('To “Page A”')).toBeNull();
  });
});
