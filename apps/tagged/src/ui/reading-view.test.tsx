// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReadingItem } from '../background/messages.reading';
import { MAX_PASTE_CHARS } from '../domain/reading/links';
import { ReadingView } from './ReadingView';
import type { PaletteTransport } from './runtime-client';

afterEach(cleanup);

const item = (n: number, more: Partial<ReadingItem> = {}): ReadingItem => ({
  key: `https://a.example/${n}`,
  url: `https://a.example/${n}`,
  title: `Article ${n}`,
  site: 'a.example',
  tags: [],
  status: 'unread',
  addedAt: 10_000 - n,
  suggested: [],
  ...more,
});

function fake(items: ReadingItem[]) {
  const calls: Array<[string, unknown]> = [];
  const transport = {
    send: async (op: string, args: unknown) => {
      calls.push([op, args]);
      if (op === 'reading.list') {
        return {
          items,
          tagColors: {},
          prefs: { layout: 'tiles', sort: 'added', autoApply: false },
        };
      }
      if (op === 'reading.measure') return { changed: false };
      return { summary: 'ok' };
    },
  } as unknown as PaletteTransport;
  const of = (op: string) => calls.filter(([o]) => o === op).map(([, a]) => a);
  return { transport, of };
}

describe('the Reading view', () => {
  it('says how to add when empty', async () => {
    render(<ReadingView transport={fake([]).transport} />);
    expect((await screen.findByTestId('reading-empty')).textContent).toContain('Add to Reading');
  });

  it('draws 5,000 articles a screenful at a time', async () => {
    render(
      <ReadingView transport={fake(Array.from({ length: 5000 }, (_, i) => item(i))).transport} />
    );
    expect(await screen.findAllByTestId('reading-item')).toHaveLength(60);
    fireEvent.click(screen.getByRole('button', { name: /Show more/ }));
    expect(screen.getAllByTestId('reading-item')).toHaveLength(120);
  });

  it('works from the keyboard, and never marks finished by itself', async () => {
    const f = fake([item(1, { status: 'reading', progress: 1 }), item(2)]);
    render(<ReadingView transport={f.transport} />);
    const [first, second] = await screen.findAllByTestId('reading-item');
    expect(screen.getByText('Reached the end.')).toBeTruthy();
    expect(f.of('reading.status')).toEqual([]);
    expect(first!.getAttribute('tabindex')).toBe('0');
    expect(second!.getAttribute('tabindex')).toBe('-1');
    first!.focus();
    fireEvent.keyDown(first!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second!, { key: 'Enter' });
    await waitFor(() => expect(f.of('reading.open')).toEqual([{ key: item(2).key }]));
    fireEvent.keyDown(second!, { key: 'f' });
    await waitFor(() =>
      expect(f.of('reading.status')).toEqual([{ keys: [item(2).key], status: 'finished' }])
    );
    fireEvent.keyDown(second!, { key: 'Delete' });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove, keep the saved page' }));
    await waitFor(() =>
      expect(f.of('reading.remove')).toEqual([{ keys: [item(2).key], deletePages: false }])
    );
  });
});

/** A view over a list the actions really change. */
function living(start: ReadingItem[], reply: Record<string, unknown> = {}) {
  let items = start;
  let fail = false;
  const calls: Array<[string, any]> = [];
  const transport = {
    send: async (op: string, args: any) => {
      calls.push([op, args]);
      if (op === 'reading.list') {
        if (fail) throw new Error('no');
        return {
          items,
          tagColors: {},
          prefs: { layout: 'tiles', sort: 'added', autoApply: false },
          undo: 'u1',
          undoLabel: 'Undo adding 12 articles',
        };
      }
      if (op === 'reading.measure') return { changed: false };
      if (op === 'reading.remove') items = items.filter((i) => !args.keys.includes(i.key));
      if (op === 'reading.status') {
        items = items.map((i) => (args.keys.includes(i.key) ? { ...i, status: args.status } : i));
      }
      if (op === 'reading.tag') {
        items = items.map((i) => (i.key === args.key ? { ...i, suggested: [] } : i));
      }
      return { summary: 'ok', ...reply };
    },
  } as unknown as PaletteTransport;
  const setFail = (on: boolean) => {
    fail = on;
  };
  return { transport, calls, fail: setFail };
}

const rows = () => screen.queryAllByTestId('reading-item');
const focused = () => document.activeElement?.getAttribute('aria-label');

describe('focus stays in the list', () => {
  it('moves to the next, then the previous, then the empty state as items are removed', async () => {
    render(<ReadingView transport={living([item(1), item(2), item(3)]).transport} />);
    await screen.findAllByTestId('reading-item');
    const remove = async (n: number) => {
      fireEvent.click(screen.getByRole('button', { name: `Remove Article ${n}` }));
      fireEvent.click(screen.getByRole('button', { name: 'Remove, keep the saved page' }));
    };
    await remove(2);
    await waitFor(() => expect(focused()).toBe('Article 3'));
    await remove(3);
    await waitFor(() => expect(focused()).toBe('Article 1'));
    await remove(1);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('reading-empty')));
  });

  it('moves on when a status filter drops the article', async () => {
    render(<ReadingView transport={living([item(1), item(2)]).transport} />);
    await screen.findAllByTestId('reading-item');
    fireEvent.click(screen.getByRole('button', { name: /^Unread/ }));
    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: 'f' });
    await waitFor(() => expect(focused()).toBe('Article 2'));
    fireEvent.keyDown(rows()[0]!, { key: 'f' });
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Nothing matches'));
  });

  it('leaves focus where the person has put it while an action was on its way', async () => {
    render(<ReadingView transport={living([item(1), item(2)]).transport} />);
    await screen.findAllByTestId('reading-item');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Article 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove, keep the saved page' }));
    const site = screen.getByLabelText('Site');
    site.focus();
    await waitFor(() => expect(rows()).toHaveLength(1));
    // Past the effect that would move it.
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(site);
  });

  it('stays on the article after a suggestion chip and after Cancel', async () => {
    render(<ReadingView transport={living([item(1, { suggested: ['rust'] })]).transport} />);
    await screen.findAllByTestId('reading-item');
    const chip = screen.getByRole('button', { name: 'Add #rust to Article 1' });
    chip.focus();
    fireEvent.click(chip);
    await waitFor(() => expect(focused()).toBe('Article 1'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Article 1' }));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);
    expect(focused()).toBe('Article 1');
  });
});

describe('focus does not fall to the page', () => {
  it('goes to the status line after Undo, whose button goes', async () => {
    render(<ReadingView transport={living([item(1)]).transport} />);
    const undo = await screen.findByRole('button', { name: 'Undo adding 12 articles' });
    undo.focus();
    fireEvent.click(undo);
    expect(document.activeElement).toBe(screen.getByRole('status'));
  });

  it.each([
    'Cancel',
    'Escape',
  ])('goes back to "Add links" when the box is closed by %s', async (how) => {
    render(<ReadingView transport={living([]).transport} />);
    const add = await screen.findByRole('button', { name: 'Add links' });
    fireEvent.click(add);
    if (how === 'Cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    else fireEvent.keyDown(screen.getByLabelText('Links to add'), { key: 'Escape' });
    expect(screen.queryByLabelText('Links to add')).toBeNull();
    expect(document.activeElement).toBe(add);
  });
});

describe('what the page says', () => {
  it('counts one line that is not a link as one', async () => {
    const f = living([], { counts: { found: 0, fresh: 0, notLinks: 1 } });
    render(<ReadingView transport={f.transport} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add links' }));
    fireEvent.change(screen.getByLabelText('Links to add'), { target: { value: 'words' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect((await screen.findByTestId('paste-counts')).textContent).toBe(
      '0 links found · 0 to add · 1 not a web link'
    );
  });

  it('names the change Undo takes back, and what deleting a page loses', async () => {
    render(<ReadingView transport={living([item(1)]).transport} />);
    expect(await screen.findByRole('button', { name: 'Undo adding 12 articles' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Article 1' }));
    expect(
      screen.getByRole('button', {
        name: 'Delete the saved page, its tags and note (the bookmark stays, so the page can reappear without them)',
      })
    ).toBeTruthy();
    expect(screen.getByRole('checkbox').closest('label')?.textContent).toBe(
      'Add tags automatically when they clearly match'
    );
  });

  it('marks the selection by more than colour', async () => {
    render(<ReadingView transport={living([item(1)]).transport} />);
    await screen.findAllByTestId('reading-item');
    for (const [on, off] of [
      [/^Tiles/, /^List/],
      [/^All/, /^Unread/],
    ] as const) {
      const selected = screen.getByRole('button', { name: on });
      expect(selected.getAttribute('aria-pressed')).toBe('true');
      expect(selected.textContent).toContain('✓');
      expect(screen.getByRole('button', { name: off }).textContent).not.toContain('✓');
    }
  });

  it('shows a failed load with a Retry, not a spinner', async () => {
    const f = living([item(1)]);
    f.fail(true);
    render(<ReadingView transport={f.transport} />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('img', { name: 'Loading Reading' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Could not load your reading list.');
    f.fail(false);
    fireEvent.click(retry);
    expect(await screen.findAllByTestId('reading-item')).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the links over the limit in the box', async () => {
    const f = living([], { counts: { found: 2, fresh: 1, over: 1 }, rest: 'https://b.example/' });
    render(<ReadingView transport={f.transport} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add links' }));
    const box = screen.getByLabelText('Links to add') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'https://a.example/\nhttps://b.example/' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect((await screen.findByTestId('paste-counts')).textContent).toContain(
      '1 more than the 5000 limit, not added'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add 1' }));
    await waitFor(() => expect(box.value).toBe('https://b.example/'));
  });

  it('says the limit for a paste that is too long, and sends nothing', async () => {
    const f = living([]);
    render(<ReadingView transport={f.transport} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add links' }));
    const text = 'x'.repeat(MAX_PASTE_CHARS + 1);
    fireEvent.change(screen.getByLabelText('Links to add'), { target: { value: text } });
    expect(screen.getByRole('alert').textContent).toContain(
      '1,000,001 characters; the limit is 1,000,000'
    );
    expect((screen.getByRole('button', { name: 'Preview' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(f.calls.filter(([op]) => op === 'reading.addLinks')).toEqual([]);
  });
});
