// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import { MergedView } from './MergedView';
import type { PaletteTransport } from './runtime-client';

afterEach(cleanup);

const tab = (tabId: number, reason?: string) => ({
  tabId,
  url: `https://github.com/acme/tags/pull/${tabId}`,
  title: `PR ${tabId}`,
  name: `acme/tags #${tabId}`,
  state: 'merged 2d ago',
  ticked: !reason,
  ...(reason ? { reason } : {}),
});

function setup(pages: Array<MessageMap['github.finished']['result']>) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const transport: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'github.finished') return pages.shift() as never;
      return { summary: 'Shelved 1 tab.' } as never;
    },
  };
  render(<MergedView transport={transport} />);
  return calls;
}
const box = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name });

describe('shelving finished pull requests', () => {
  it('lists each tab with a box, unticked with its reason, and sends only the ticked', async () => {
    const calls = setup([{ tabs: [tab(1), tab(2, 'a page where you may be writing')], more: 0 }]);
    await screen.findByText(/cannot see unsaved text/);
    expect(box(/PR 1/).checked).toBe(true);
    expect(box(/PR 2/).checked).toBe(false);
    expect(screen.getByText(/a page where you may be writing/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show the next batch' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Shelve 1 tab' }));
    await screen.findByText('Shelved 1 tab.');
    expect(calls.at(-1)).toEqual({
      op: 'github.shelve',
      args: { tabs: [{ tabId: 1, url: tab(1).url }] },
    });
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('says that the other pane of a split stays open unless it is ticked', async () => {
    setup([{ tabs: [{ ...tab(1), split: true }, tab(2)], more: 0 }]);
    const note = await screen.findByText(/in a split view: the other pane stays open unless/);
    expect(note.closest('li')?.textContent).toContain('PR 1');
    expect(screen.getAllByText(/in a split view/)).toHaveLength(1);
  });

  it('sends nothing when nothing is ticked', async () => {
    setup([{ tabs: [tab(1)], more: 0 }]);
    fireEvent.click(await screen.findByRole('checkbox', { name: /PR 1/ }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Shelve 0 tabs' }).disabled).toBe(
      true
    );
  });

  it('says how many are left and offers the next batch, without repeating any', async () => {
    const calls = setup([
      { tabs: [tab(1)], more: 2 },
      { tabs: [tab(2)], more: 1 },
      { tabs: [tab(3)], more: 0 },
    ]);
    await screen.findByText('2 more tabs after these.');
    fireEvent.click(screen.getByRole('button', { name: 'Show the next batch' }));
    await screen.findByRole('checkbox', { name: /PR 2/ });
    fireEvent.click(screen.getByRole('button', { name: 'Show the next batch' }));
    await screen.findByRole('checkbox', { name: /PR 3/ });
    expect(calls.at(-1)).toEqual({ op: 'github.finished', args: { seen: [1, 2] } });
  });

  it('says when there is nothing', async () => {
    setup([{ tabs: [], more: 0 }]);
    await screen.findByText('No tabs of merged or closed pull requests.');
  });
});
