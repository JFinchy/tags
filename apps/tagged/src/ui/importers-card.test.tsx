// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_IMPORT_BYTES } from '../domain/import/formats';
import { decodeImportFile, ImportersCard } from './ImportersCard';
import type { PaletteTransport } from './runtime-client';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const counts = {
  added: 0,
  updated: 0,
  unchanged: 0,
  failed: 0,
  private: 0,
  kept: 0,
  removed: 0,
  left: 0,
};
const state = (status: string, done: number) => ({
  id: 'j',
  format: 'onetab',
  status,
  done,
  total: 200,
  counts: { ...counts, added: done },
});
const preview = {
  ok: true,
  format: 'onetab',
  newPages: 1,
  alreadySaved: 0,
  toUpdate: 0,
  skipped: { javascript: 2 },
  newTags: 1,
  tagNames: ['<b>t</b>'],
  newWorkspaces: 0,
  sample: ['<img src=x onerror=alert(1)>'],
};

function transport(answers: Record<string, unknown[]>) {
  const calls: string[] = [];
  const t: PaletteTransport = {
    async send(op) {
      calls.push(op);
      const queue = answers[op] ?? [];
      return (queue.length > 1 ? queue.shift() : queue[0]) as never;
    },
  };
  return { t, calls };
}

describe('ImportersCard', () => {
  it('shows titles and names as text, then imports batch by batch', async () => {
    const { t, calls } = transport({
      'importers.status': [{ state: null }],
      'importers.preview': [preview],
      'importers.start': [{ ok: true, state: state('running', 0) }],
      'importers.step': [{ state: state('running', 100) }, { state: state('done', 200) }],
    });
    const view = render(<ImportersCard transport={t} />);
    fireEvent.change(screen.getByLabelText('Paste an export'), {
      target: { value: 'https://a.test/' },
    });
    fireEvent.click(screen.getByText('Preview'));
    await screen.findByTestId('importers-preview');
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(view.container.querySelector('img, b')).toBeNull();
    expect(screen.getByText(/Skipped 2: javascript: links/)).toBeTruthy();
    fireEvent.click(screen.getByText('Import'));
    await screen.findByText(/200 of 200/);
    expect(calls.filter((c) => c === 'importers.step')).toHaveLength(2);
  });

  it('offers to resume or undo an unfinished import, and undoes until done', async () => {
    const { t, calls } = transport({
      'importers.status': [{ state: state('running', 100) }],
      'importers.undo': [
        { status: 'undoing', counts },
        { status: 'undone', counts: { ...counts, removed: 99, kept: 1, left: 2 } },
      ],
    });
    render(<ImportersCard transport={t} />);
    await screen.findByText('Resume');
    fireEvent.click(screen.getByText('Undo this import'));
    await waitFor(() =>
      expect(screen.getByTestId('importers-note').textContent).toContain(
        '99 pages removed, 1 kept because it was changed or merged since the import. ' +
          '2 pages of sites that are now private were left as they are.'
      )
    );
    expect(calls.filter((c) => c === 'importers.undo')).toHaveLength(2);
  });

  it('reads UTF-8 and marked UTF-16, and refuses other encodings', () => {
    expect(decodeImportFile(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe('a');
    expect(decodeImportFile(new Uint8Array([0xff, 0xfe, 0x61, 0]))).toBe('a');
    expect(decodeImportFile(new Uint8Array([0xfe, 0xff, 0, 0x61]))).toBe('a');
    expect(decodeImportFile(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBeUndefined();
    expect(decodeImportFile(new Uint8Array([0x61, 0]))).toBeUndefined();
  });

  it('keeps the file chooser in the keyboard order', () => {
    const { t } = transport({ 'importers.status': [{ state: null }] });
    render(<ImportersCard transport={t} />);
    expect(screen.getByLabelText('Choose a file…').className).toBe('sr-only');
  });

  it('says what failed: a preview has imported nothing', async () => {
    const t: PaletteTransport = {
      async send(op) {
        if (op === 'importers.status') return { state: null } as never;
        throw new Error('gone');
      },
    };
    render(<ImportersCard transport={t} />);
    fireEvent.change(screen.getByLabelText('Paste an export'), { target: { value: 'x' } });
    fireEvent.click(screen.getByText('Preview'));
    await waitFor(() =>
      expect(screen.getByTestId('importers-note').textContent).toBe(
        'That could not be read, so nothing was changed.'
      )
    );
  });

  it('says a paste over 20 MB is too large, without sending it', async () => {
    const { t, calls } = transport({ 'importers.status': [{ state: null }] });
    render(<ImportersCard transport={t} />);
    fireEvent.change(screen.getByLabelText('Paste an export'), {
      target: { value: 'a'.repeat(MAX_IMPORT_BYTES + 1) },
    });
    fireEvent.click(screen.getByText('Preview'));
    await waitFor(() =>
      expect(screen.getByTestId('importers-note').textContent).toContain('larger than 20 MB')
    );
    expect(calls).not.toContain('importers.preview');
  });

  it('says Undo is going, then puts focus on its result', async () => {
    let finishUndo: (value: unknown) => void = () => undefined;
    const t: PaletteTransport = {
      async send(op) {
        if (op === 'importers.status') return { state: state('done', 200) } as never;
        return new Promise((resolve) => {
          finishUndo = resolve;
        }) as never;
      },
    };
    render(<ImportersCard transport={t} />);
    fireEvent.click(await screen.findByText('Undo this import'));
    expect(screen.getByTestId('importers-note').textContent).toContain('Undoing');
    finishUndo({ status: 'undone', counts });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('importers-note')));
  });

  it('puts focus on the result of an import', async () => {
    const { t } = transport({
      'importers.status': [{ state: null }],
      'importers.preview': [preview],
      'importers.start': [{ ok: true, state: state('done', 200) }],
      'importers.step': [{ state: state('done', 200) }],
    });
    render(<ImportersCard transport={t} />);
    fireEvent.change(screen.getByLabelText('Paste an export'), { target: { value: 'x' } });
    fireEvent.click(screen.getByText('Preview'));
    fireEvent.click(await screen.findByText('Import'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('importers-job')));
  });

  const paste = () =>
    fireEvent.change(screen.getByLabelText('Paste an export'), { target: { value: 'x' } });
  const focused = (id: string) =>
    waitFor(() => expect(document.activeElement).toBe(screen.getByTestId(id)));

  it('puts focus on the preview, and on the reason when Preview or Import is refused', async () => {
    const refused = { ok: false, message: 'There is nothing new to import.' };
    const { t } = transport({
      'importers.status': [{ state: null }],
      'importers.preview': [preview, { ok: false, message: 'No links.' }],
      'importers.start': [refused],
    });
    render(<ImportersCard transport={t} />);
    paste();
    fireEvent.click(screen.getByText('Preview'));
    await waitFor(() =>
      expect(document.activeElement?.contains(screen.getByTestId('importers-preview'))).toBe(true)
    );
    fireEvent.click(screen.getByText('Import'));
    await focused('importers-note');
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByText('Preview'));
    await focused('importers-note');
    expect(screen.getByTestId('importers-note').textContent).toBe('No links.');
  });

  for (const stop of [false, true]) {
    it(`puts focus on the import after Resume${stop ? ' and Stop' : ''}`, async () => {
      let answer: (value: unknown) => void = () => undefined;
      const t: PaletteTransport = {
        async send(op) {
          if (op === 'importers.status') return { state: state('running', 100) } as never;
          if (op === 'importers.stop') return { state: state('stopped', 100) } as never;
          return new Promise((resolve) => {
            answer = resolve;
          }) as never;
        },
      };
      render(<ImportersCard transport={t} />);
      fireEvent.click(await screen.findByText('Resume'));
      if (stop) fireEvent.click(await screen.findByText('Stop'));
      answer({ state: state(stop ? 'running' : 'done', 200) });
      await focused('importers-job');
    });
  }

  it('says after a failed Undo that part may be gone, and offers to finish it', async () => {
    let asked = 0;
    const t: PaletteTransport = {
      async send(op) {
        if (op === 'importers.status') {
          asked += 1;
          return { state: state(asked > 1 ? 'undoing' : 'done', 200) } as never;
        }
        throw new Error('gone');
      },
    };
    render(<ImportersCard transport={t} />);
    fireEvent.click(await screen.findByText('Undo this import'));
    await screen.findByText('Finish Undo');
    await focused('importers-note');
    expect(screen.getByTestId('importers-note').textContent).toBe(
      'Undo did not finish. Part of the import may already be taken back; run Undo again to finish it.'
    );
  });

  it('says "1 page"', async () => {
    const { t } = transport({
      'importers.status': [{ state: state('done', 200) }],
      'importers.undo': [{ status: 'undone', counts: { ...counts, removed: 1, left: 1 } }],
    });
    render(<ImportersCard transport={t} />);
    fireEvent.click(await screen.findByText('Undo this import'));
    await waitFor(() =>
      expect(screen.getByTestId('importers-note').textContent).toBe(
        'Import undone: 1 page removed. 1 page of a site that is now private was left as it is.'
      )
    );
  });
});
