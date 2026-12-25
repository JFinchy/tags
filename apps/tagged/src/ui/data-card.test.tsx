// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import { DataCard, describeAdopt } from './DataCard';
import { NoticeBanner } from './NoticeBanner';
import type { PaletteTransport } from './runtime-client';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const result = (over = {}) => ({
  scanned: 5,
  added: 3,
  existing: 0,
  skipped: 1,
  duplicates: 1,
  removed: 0,
  droppedFolders: 0,
  ...over,
});

function make(handlers: Partial<{ [K in MessageOp]: (a: MessageMap[K]['args']) => unknown }> = {}) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const t: PaletteTransport = {
    async send(op, args) {
      calls.push({ op, args });
      const h = (handlers as Record<string, (a: unknown) => unknown>)[op];
      if (h) return (await h(args)) as never;
      if (op === 'adopt.tree') {
        return {
          folders: [
            {
              id: '1',
              title: 'Bookmarks bar',
              children: [{ id: '7', title: 'Reading', children: [] }],
            },
          ],
        } as never;
      }
      if (op === 'adopt.get')
        return {
          selection: { all: false, folderIds: [] },
          progress: { state: 'idle', done: 0, total: 0 },
        } as never;
      if (op === 'adopt.status')
        return { progress: { state: 'running', done: 3210, total: 12000 } } as never;
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls };
}

describe('describeAdopt', () => {
  it('reads as a sentence and leaves out zero parts', () => {
    expect(describeAdopt(result())).toBe(
      'Indexed 3 bookmarks · 3 new · 1 skipped (not web pages) · 1 duplicate.'
    );
    expect(describeAdopt(result({ added: 0, existing: 1, skipped: 0, duplicates: 0 }))).toBe(
      'Indexed 1 bookmark.'
    );
  });
});

describe('DataCard adopt', () => {
  it('sends the chosen folders and shows progress while it runs', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { t, calls } = make({
      'adopt.set': async () => {
        await gate;
        return { selection: { all: false, folderIds: ['7'] }, result: result() };
      },
    });
    render(<DataCard transport={t} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reading' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to search' }));
    await waitFor(() =>
      expect(screen.getByTestId('adopt-progress').textContent).toBe('Indexed 3,210 of 12,000')
    );
    release();
    await waitFor(() =>
      expect(screen.getByTestId('adopt-progress').textContent).toContain('Indexed 3 bookmarks')
    );
    expect(calls.find((c) => c.op === 'adopt.set')?.args).toEqual({ all: false, folderIds: ['7'] });
  });

  it('"All bookmarks" hides the folder list and sends all: true', async () => {
    const { t, calls } = make({
      'adopt.set': () => ({ selection: { all: true, folderIds: [] }, result: result() }),
    });
    render(<DataCard transport={t} />);
    await screen.findByRole('checkbox', { name: 'Reading' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'All bookmarks' }));
    expect(screen.queryByRole('checkbox', { name: 'Reading' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add to search' }));
    await waitFor(() =>
      expect(calls.find((c) => c.op === 'adopt.set')?.args).toEqual({ all: true, folderIds: [] })
    );
  });
});

describe('DataCard export, import, reset', () => {
  it('export downloads through an object URL named for the file, then revokes it', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(`${this.download}|${this.href}`);
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { t } = make({
      'data.export': () => ({
        json: '{"a":1}',
        filename: 'tagged-export-2026-12-16.json',
        counts: { tags: 1, pages: 2, stashedGroups: 0 },
      }),
    });
    render(<DataCard transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Export' }));
    await waitFor(() => expect(clicked).toEqual(['tagged-export-2026-12-16.json|blob:x']));
    expect(create).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(revoke).toHaveBeenCalledWith('blob:x');
    vi.useRealTimers();
  });

  it('import sends the text and the settings choice (off by default); a rejected file shows the message', async () => {
    const { t, calls } = make({
      'data.import': () => ({
        ok: false,
        error: 'newer-version',
        message: 'That export was made by a newer Tagged.',
      }),
    });
    render(<DataCard transport={t} />);
    const input = await screen.findByLabelText('Import file');
    const file = new File(['{"x":1}'], 'e.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(screen.getByTestId('data-note').textContent).toContain('newer Tagged')
    );
    expect(calls.find((c) => c.op === 'data.import')?.args).toEqual({
      json: '{"x":1}',
      includeSettings: false,
    });
  });

  it('the import report says what happened to the reading rows', async () => {
    const { t } = make({
      'data.import': () => ({
        ok: true,
        pagesAdded: 1,
        pagesMerged: 0,
        tagsAdded: 0,
        readingAdded: 2,
        workspacesAdded: 0,
        workspacesKept: 0,
        workspacesOverLimit: 0,
        rejected: { pages: 0, tags: 0, groups: 0, workspaces: 0, reading: 1 },
        settingsApplied: [],
      }),
    });
    render(<DataCard transport={t} />);
    const input = await screen.findByLabelText('Import file');
    fireEvent.change(input, { target: { files: [new File(['{}'], 'e.json')] } });
    await waitFor(() =>
      expect(screen.getByTestId('data-note').textContent).toContain(
        'Reading: 2 added, 1 rejected (invalid).'
      )
    );
  });

  it('the import report says what was left out, in plain words', async () => {
    const { t } = make({
      'data.import': () => ({
        ok: true,
        pagesAdded: 0,
        pagesMerged: 0,
        tagsAdded: 0,
        workspacesAdded: 0,
        workspacesKept: 0,
        workspacesOverLimit: 0,
        rejected: { pages: 0, tags: 0, groups: 0, sites: 0, workspaces: 0, savedPaths: 2 },
        settingsApplied: [],
        keptYours: { tags: 1, savedPaths: 2 },
        settingsLeftOut: ['shelf.untaggedIdleMs'],
        rulesLimited: 1,
        savedPathsElsewhere: 1,
      }),
    });
    render(<DataCard transport={t} />);
    const input = await screen.findByLabelText('Import file');
    fireEvent.change(input, { target: { files: [new File(['{}'], 'e.json')] } });
    await waitFor(() =>
      expect(screen.getByTestId('data-note').textContent).toContain(
        ' 2 invalid rows skipped. Yours were kept where the file differs: 1 tag, 2 saved paths.' +
          ' Left out, so that no more tabs close than before: Shelf time for untagged tabs,' +
          ' closing options of 1 site rule. Change these in Settings if you want them.' +
          ' 1 saved path was left out: the address is not one of the site’s.'
      )
    );
  });

  it('a file over 50 MB is refused in the page without sending anything', async () => {
    const { t, calls } = make();
    render(<DataCard transport={t} />);
    const input = await screen.findByLabelText('Import file');
    const big = new File(['x'], 'big.json');
    Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() =>
      expect(screen.getByTestId('data-note').textContent).toContain('larger than 50 MB')
    );
    expect(calls.some((c) => c.op === 'data.import')).toBe(false);
  });

  it('reset stays disabled until the word "reset" is typed, then sends it', async () => {
    const { t, calls } = make({ 'data.reset': () => ({ status: 'reset', pages: 1, tags: 1 }) });
    const onReset = vi.fn();
    render(<DataCard transport={t} onReset={onReset} />);
    const button = (await screen.findByRole('button', {
      name: 'Reset Tagged data',
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const box = screen.getByLabelText('Type reset to confirm');
    fireEvent.change(box, { target: { value: 'rese' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(box, { target: { value: 'reset' } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() =>
      expect(calls.find((c) => c.op === 'data.reset')?.args).toEqual({ confirm: 'reset' })
    );
    await waitFor(() =>
      expect(screen.getByTestId('data-note').textContent).toContain('bookmarks were not touched')
    );
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('a blocked reset says a close is in progress', async () => {
    const { t } = make({
      'data.reset': () => ({
        status: 'blocked',
        reason: 'close-in-progress',
        rows: 1,
        message: 'A close is in progress, so nothing was reset.',
      }),
    });
    render(<DataCard transport={t} />);
    fireEvent.change(await screen.findByLabelText('Type reset to confirm'), {
      target: { value: 'reset' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset Tagged data' }));
    await waitFor(() =>
      expect(screen.getByTestId('data-note').textContent).toContain('close is in progress')
    );
  });
});

describe('NoticeBanner', () => {
  it('shows the notice once, and dismissing tells the worker', async () => {
    const { t, calls } = make({
      'data.notice': () => ({
        notice: { id: 'n1', text: 'Tagged folder was deleted. Recreated it with 42 pages.', at: 1 },
      }),
      'data.notice.dismiss': () => ({ dismissed: true }),
    });
    render(<NoticeBanner transport={t} />);
    expect((await screen.findByTestId('notice')).textContent).toContain(
      'Recreated it with 42 pages.'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('notice')).toBeNull();
    await waitFor(() =>
      expect(calls.find((c) => c.op === 'data.notice.dismiss')?.args).toEqual({ id: 'n1' })
    );
  });

  it('renders nothing when there is no notice or the worker is unreachable', async () => {
    render(<NoticeBanner transport={make({ 'data.notice': () => ({ notice: null }) }).t} />);
    render(<NoticeBanner transport={make().t} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('notice')).toBeNull();
  });
});
