// @vitest-environment happy-dom
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from '../../runtime-client';
import { TabsScreen } from '../tabs/TabsScreen';
import { PileScreen } from './PileScreen';

afterEach(cleanup);
const LINKS = [
  { url: 'https://a.example/one', title: 'One', site: 'a.example', have: 'open' },
  { url: 'https://b.example/two', title: 'Two', site: 'b.example' },
];

function setup(
  answer: (args: { text: string }) => object = () => ({ summary: 'Done', step: 's' })
) {
  const send = vi.fn(async (op: string, args: { text: string }) => {
    if (op === 'pile.look') {
      const n = args.text.includes('example') ? LINKS : [];
      return { links: n, private: args.text.includes('secret') ? 1 : 0 };
    }
    if (op === 'pile.do') return answer(args);
    return { tags: [] };
  });
  const said = { onDone: vi.fn(), onSaid: vi.fn(), onBack: vi.fn() };
  render(
    <PileScreen
      transport={{ send } as unknown as PaletteTransport}
      text="https://a.example/one https://b.example/two secret"
      {...said}
    />
  );
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const type = (value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name: 'Text with links' }), {
      target: { value },
    });
  return { send, press, type, ...said };
}

describe('a pile of links', () => {
  it('says which ones you have, and only counts private ones', async () => {
    setup();
    expect(await screen.findByText('2 links')).toBeTruthy();
    expect(screen.getByText(/1 you already have/)).toBeTruthy();
    expect(screen.getByText('a.example, already open')).toBeTruthy();
    expect(screen.getByText(/1 private link left out/)).toBeTruthy();
  });

  it('needs links, and a tag for a workspace', async () => {
    const { send, press, type } = setup();
    await screen.findByText('2 links');
    press('Make a workspace');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Type a tag first/);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Tags for all of them');
    type('nothing here');
    expect(await screen.findByText('No web addresses in that text.')).toBeTruthy();
    press('Save them');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Paste something with links first.'
    );
    expect(send.mock.calls.some(([op]) => op === 'pile.do')).toBe(false);
  });

  it('keeps what is over the limit in the box, and stays open', async () => {
    const { press, onSaid, onDone } = setup(({ text }) =>
      text.includes('one')
        ? { summary: 'Opened 1 page', step: 's1', rest: 'https://b.example/two' }
        : { summary: 'Opened the last', step: 's2' }
    );
    await screen.findByText('2 links');
    press('Open them');
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith('Opened 1 page', 's1'));
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Text with links' })).toHaveProperty(
      'value',
      'https://b.example/two'
    );
    press('Open them');
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('Opened the last', 's2'));
  });

  it('copies one address on each line', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { press, onSaid } = setup();
    await screen.findByText('2 links');
    press('Copy a clean list');
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith('Copied 2 links'));
    expect(writeText).toHaveBeenCalledWith('https://a.example/one\nhttps://b.example/two');
    vi.unstubAllGlobals();
  });
});

describe('pasting into the search box', () => {
  function search(presenting = false) {
    const send = vi.fn(async (op: string) => {
      if (op === 'pile.look') return { links: LINKS, private: 0 };
      if (op === 'tabs.list')
        return {
          open: [],
          saved: [],
          counts: {},
          tagColors: {},
          tagSlots: [],
          windows: [],
          presenting,
          now: 1,
        };
      return { workspaces: [], tags: [] };
    });
    render(
      <TabsScreen
        surface="popover"
        transport={{ send } as unknown as PaletteTransport}
        onOpenShortcuts={vi.fn()}
        onOpenSettings={vi.fn()}
        onCloseDialog={vi.fn(async () => undefined)}
        onSaid={vi.fn()}
        onProblem={vi.fn()}
      />
    );
    const box = screen.getByRole('textbox', { name: 'Search tabs' });
    return (text: string) => {
      const event = createEvent.paste(box, { clipboardData: { getData: () => text } });
      fireEvent(box, event);
      return event.defaultPrevented;
    };
  }

  it('opens the screen for two links, and leaves one link or the same one twice alone', async () => {
    const paste = search();
    expect(paste('https://a.example/one')).toBe(false);
    expect(paste('https://a.example/one, https://a.example/one')).toBe(false);
    expect(paste('see (https://a.example/one) and <https://b.example/two>')).toBe(true);
    expect(await screen.findByText('2 links')).toBeTruthy();
  });

  it('is held while presenting', async () => {
    const paste = search(true);
    await screen.findByText(/Nothing here|No tabs|Nothing/);
    paste('https://a.example/one https://b.example/two');
    await waitFor(() => expect(screen.getByText(/Not shown while you present/)).toBeTruthy());
    expect(screen.queryByText('2 links')).toBeNull();
  });
});
