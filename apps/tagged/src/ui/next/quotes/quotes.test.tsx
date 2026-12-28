// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ComponentProps, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteTransport } from '../../runtime-client';
import { PeekQuotes } from './PeekQuotes';
import { QuoteOffer } from './QuoteOffer';

afterEach(cleanup);
const answering = (answers: Record<string, unknown>) => {
  const send = vi.fn(async (op: string, _args: unknown) => {
    if (answers[op] instanceof Error) throw answers[op];
    return answers[op];
  });
  return { send, transport: { send } as unknown as PaletteTransport };
};
const URL = 'https://a.example/';
/** As the frame does: what was answered is remembered there, not in the line. */
function Offer(props: Pick<ComponentProps<typeof QuoteOffer>, 'surface' | 'transport' | 'onSaid'>) {
  const [answered, setAnswered] = useState<string>();
  const [shown, setShown] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setShown(!shown)}>
        Type
      </button>
      {shown ? <QuoteOffer {...props} answered={answered} onAnswer={setAnswered} /> : null}
    </>
  );
}

describe('the line about a selection (tags-6hbg)', () => {
  it('shortens a long one on screen and saves all of it', async () => {
    const text = 'word '.repeat(300).trim();
    const { send, transport } = answering({
      'quotes.offer': { text, url: URL, title: 'A', cut: true },
      'quotes.save': { summary: 'Saved', step: 's1' },
    });
    const said = vi.fn();
    render(<Offer surface="popover" transport={transport} onSaid={said} />);
    const line = await screen.findByText(/^You selected/);
    expect(line.textContent?.length).toBeLessThan(260);
    expect(line.textContent).toContain('only the start is kept');
    fireEvent.click(screen.getByRole('button', { name: 'Save this quote' }));
    await waitFor(() => expect(said).toHaveBeenCalledWith('Saved', 's1'));
    expect(send).toHaveBeenCalledWith('quotes.save', { url: URL, text });
    expect(screen.queryByText(/^You selected/)).toBeNull();
  });

  it('never asks in the full page, and stays quiet when refused', async () => {
    const full = answering({});
    render(<Offer surface="full-tab" transport={full.transport} onSaid={vi.fn()} />);
    expect(full.send).not.toHaveBeenCalled();
    const held = answering({ 'quotes.offer': new Error('presenting') });
    const { container } = render(
      <Offer surface="popover" transport={held.transport} onSaid={vi.fn()} />
    );
    await waitFor(() => expect(held.send).toHaveBeenCalled());
    expect(container.textContent).toBe('Type');
  });

  it('is not offered again after “Not now”, though the line went away meanwhile', async () => {
    const { send, transport } = answering({
      'quotes.offer': { text: 'One', url: URL, title: 'A' },
    });
    render(<Offer surface="popover" transport={transport} onSaid={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Type' }));
    fireEvent.click(screen.getByRole('button', { name: 'Type' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByText(/^You selected/)).toBeNull();
  });

  it('says so when it could not be saved', async () => {
    const { transport } = answering({
      'quotes.offer': { text: 'One', url: URL, title: 'A' },
      'quotes.save': new Error('not-found'),
    });
    const said = vi.fn();
    render(<Offer surface="popup" transport={transport} onSaid={said} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Save this quote' }));
    await waitFor(() => expect(said).toHaveBeenCalledOnce());
    expect(said.mock.calls[0]?.[0]).toMatch(/did not work/i);
  });
});

it.each([
  true,
  false,
])('Peek goes to a quote (over its page: %s), and removes that one', async (here) => {
  const { send, transport } = answering({
    'quotes.list': {
      key: 'k',
      here,
      quotes: [
        { text: 'One', at: 1, link: '#1' },
        { text: 'Two', at: 2, link: '#2' },
      ],
    },
    'quotes.open': { found: true },
    'quotes.remove': { summary: 'Removed the quote', step: 's2' },
  });
  const [said, opened] = [vi.fn(), vi.fn()];
  const tab = vi.spyOn(window, 'open').mockReturnValue(null);
  render(<PeekQuotes transport={transport} url={URL} onSaid={said} onOpened={opened} />);
  await screen.findByText('Two');
  fireEvent.click(screen.getAllByRole('button', { name: 'Go to it' })[1] as HTMLElement);
  await waitFor(() => expect(opened).toHaveBeenCalled());
  if (here) expect(send).toHaveBeenCalledWith('quotes.open', { key: 'k', at: 2 });
  expect(tab.mock.calls).toEqual(here ? [] : [['#2', '_blank', 'noopener']]);
  tab.mockRestore();
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1] as HTMLElement);
  await waitFor(() => expect(said).toHaveBeenCalledWith('Removed the quote', 's2'));
  expect(send).toHaveBeenCalledWith('quotes.remove', { key: 'k', at: 2 });
});
