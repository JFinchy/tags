// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MeaningStatus } from '../domain/search/service';
import type { PaletteTransport } from './runtime-client';
import { SearchCard } from './SearchCard';

vi.mock('wxt/browser', () => ({ browser: {} }));
afterEach(cleanup);

const status = (over: Partial<MeaningStatus> = {}): MeaningStatus => ({
  enabled: true,
  indexAll: false,
  allSitesGranted: false,
  model: { state: 'ready', received: 1, total: 23_000_000 },
  indexed: 2,
  pages: 3,
  excerpts: 0,
  paused: false,
  ...over,
});

function setup(current: MeaningStatus, granted = true) {
  const send = vi.fn(async (_op: string, _args: unknown) => current);
  const listeners: Array<() => void> = [];
  const permission = {
    request: vi.fn(async () => granted),
    remove: vi.fn(async () => true),
    onChange: (listener: () => void) => {
      listeners.push(listener);
      return () => undefined;
    },
  };
  render(
    <SearchCard transport={{ send } as unknown as PaletteTransport} permission={permission} />
  );
  const change = () => {
    for (const l of listeners) l();
  };
  return { send, permission, change };
}
const allPages = () =>
  screen.findByRole('checkbox', { name: 'Index the text of every stashed page' });

describe('Settings > Search', () => {
  it('asks for all sites inside the click, and saves only if granted', async () => {
    const { send, permission } = setup(status());
    fireEvent.click(await allPages());
    expect(permission.request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(send).toHaveBeenCalledWith('meaning.set', { indexAll: true }));
  });

  it('changes nothing when access is denied, and says so', async () => {
    const { send } = setup(status(), false);
    fireEvent.click(await allPages());
    await screen.findByText(/was not granted/);
    expect(send.mock.calls.map((c) => c[0])).not.toContain('meaning.set');
  });

  it('says when access was revoked later', async () => {
    setup(status({ indexAll: true }));
    await screen.findByText(/access was removed/);
    expect((await allPages()) as HTMLInputElement).toHaveProperty('checked', false);
  });

  it('offers cancel while downloading and retry after a failure', async () => {
    const a = setup(status({ model: { state: 'downloading', received: 5, total: 10 } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(a.send).toHaveBeenCalledWith('meaning.model', { action: 'cancel' });
    cleanup();
    const b = setup(
      status({ model: { state: 'failed', received: 0, total: 10, error: 'offline' } })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(b.send).toHaveBeenCalledWith('meaning.model', { action: 'retry' });
  });

  it('re-reads the state when access changes outside the page', async () => {
    let current = status({ indexAll: true, allSitesGranted: true, indexed: 3 });
    const e = setup(current);
    e.send.mockImplementation(async () => current);
    expect(await allPages()).toHaveProperty('checked', true);
    current = status({ indexAll: true, allSitesGranted: false, indexed: 3 });
    e.change();
    await screen.findByText(/access was removed/);
  });

  it('can delete captured text while any exists, even with the feature off', async () => {
    const off = { enabled: false, indexed: 0, model: { state: 'absent', received: 0, total: 1 } };
    const e = setup(status({ ...(off as Partial<MeaningStatus>), excerpts: 2 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete captured text' }));
    expect(e.send).toHaveBeenCalledWith('meaning.model', { action: 'deleteText' });
  });

  it('shows access that is still held with the feature off, and gives it back', async () => {
    const e = setup(status({ enabled: false, allSitesGranted: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove access' }));
    expect(e.permission.remove).toHaveBeenCalledTimes(1);
  });

  it('says removing all-sites access may take localhost with it, only while held', async () => {
    let current = status({ indexAll: true, allSitesGranted: false, indexed: 3 });
    const e = setup(current);
    e.send.mockImplementation(async () => current);
    await allPages();
    expect(screen.queryByText(/localhost access/)).toBeNull();
    current = status({ indexAll: true, allSitesGranted: true, indexed: 3 });
    e.change();
    await screen.findByText(/may also remove localhost access/);
  });

  it('can remove partial model files, and offers a needed download', async () => {
    setup(
      status({
        indexed: 0,
        model: { state: 'absent', received: 0, total: 1, error: 'Needs download' },
      })
    );
    await screen.findByText(/Needs download/);
    await screen.findByRole('button', { name: 'Download' });
    await screen.findByRole('button', { name: 'Remove model and index' });
  });
});
