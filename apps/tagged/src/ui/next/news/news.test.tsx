// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NewsItem } from '../../../background/messages.news';
import { fakeTransport } from '../fake-transport';
import { NewsLine } from './NewsLine';

afterEach(cleanup);
const crash: NewsItem = { id: 'crash:1', kind: 'crash', text: 'Closed.', yes: 'Bring them back' };
const back: NewsItem = { id: 'back:2', kind: 'back', text: '2 tabs are back from snooze.' };

function setup(items: Array<NewsItem | null>, more: Record<string, unknown> = {}) {
  let at = 0;
  const next = () => {
    at += 1;
    return { done: true, summary: 'Did it', step: 's1' };
  };
  const f = fakeTransport({
    'news.get': () => ({ item: items[at] ?? null }),
    'news.do': next,
    'news.later': next,
    ...more,
  });
  const onGo = vi.fn();
  const onSaid = vi.fn();
  const onSteps = vi.fn();
  render(<NewsLine transport={f.transport} onGo={onGo} onSaid={onSaid} onSteps={onSteps} />);
  return { ...f, onGo, onSaid, onSteps };
}
const button = (name: string) => screen.findByRole('button', { name });

describe('the line for news', () => {
  it('shows nothing at all when nothing waits, or when the answer fails', async () => {
    const { argsOf } = setup([]);
    await waitFor(() => expect(argsOf('news.get')).toHaveLength(1));
    expect(document.querySelector('.offer')).toBeNull();
  });

  it('does it, says so with the step to undo, and shows the next one alone', async () => {
    const { onSaid, argsOf } = setup([crash, back]);
    fireEvent.click(await button('Bring them back'));
    await screen.findByText(back.text);
    expect(document.querySelectorAll('.offer')).toHaveLength(1);
    expect(argsOf('news.do')).toEqual([{ id: 'crash:1' }]);
    expect(onSaid).toHaveBeenCalledWith('Did it', 's1');
  });

  it('“Not now” puts it off; something only to know has just OK', async () => {
    const { argsOf } = setup([crash, back]);
    fireEvent.click(await button('Not now'));
    fireEvent.click(await button('OK'));
    await waitFor(() => expect(document.querySelector('.offer')).toBeNull());
    expect(argsOf('news.later')).toEqual([{ id: 'crash:1' }, { id: 'back:2' }]);
  });

  it('shows the next step with its page, Done and all steps, and no “Not now”', async () => {
    const steps = { id: 'w', name: 'Push', done: 1, total: 6, step: 's2', next: 'Sign in' };
    const next: NewsItem = { id: 'run:1:s2', kind: 'run', text: 'Push', yes: 'Done', steps };
    const last = { id: 'w', name: 'Push', done: 6, total: 6 };
    const over: NewsItem = { id: 'run:1:done', kind: 'run', text: 'Push', steps: last };
    const { onSteps, argsOf } = setup([next, over]);
    await screen.findByText('Next: Sign in');
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    fireEvent.click(await button('Open it'));
    fireEvent.click(await button('All steps'));
    expect(onSteps.mock.calls).toEqual([['w', 's2'], ['w']]);
    fireEvent.click(await button('Done'));
    await screen.findByText('Every step is done.');
    expect(argsOf('news.do')).toEqual([{ id: 'run:1:s2' }]);
    await button('Finish');
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('the quiet button can be an answer too: it is named, and what it did is said', async () => {
    const morning: NewsItem = {
      id: 'morning:1',
      kind: 'morning',
      lead: 'Good morning.',
      text: 'Yesterday’s tabs are saved.',
      no: 'Start fresh',
    };
    const { onSaid } = setup([morning]);
    fireEvent.click(await button('Start fresh'));
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith('Did it', 's1'));
  });

  it('the rest of a double click answers nothing', async () => {
    const { argsOf } = setup([crash]);
    const yes = await button('Bring them back');
    fireEvent.click(yes, { detail: 2 });
    expect(argsOf('news.do')).toEqual([]);
    act(() => {
      yes.click();
      yes.click();
    });
    await waitFor(() => expect(argsOf('news.do')).toHaveLength(1));
  });

  it('leads to a place, or to the full page where this one may not do it', async () => {
    const a = setup([{ ...crash, full: true }]);
    fireEvent.click(await button('Bring them back'));
    expect(a.onGo).toHaveBeenCalledWith('news');
    expect(a.argsOf('news.do')).toEqual([]);
    cleanup();
    const b = setup([
      { id: 'setup', kind: 'setup', text: 'x', yes: 'Go', go: 'setup', full: true },
    ]);
    fireEvent.click(await button('Go'));
    expect(b.onGo).toHaveBeenCalledWith('setup');
  });

  it('a failure is said and the line stays', async () => {
    const { onSaid } = setup([crash], {
      'news.do': () => {
        throw new Error('x');
      },
    });
    fireEvent.click(await button('Bring them back'));
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith(expect.stringMatching(/did not work/)));
    expect(await button('Bring them back')).toBeTruthy();
  });

  it('looks again when the person comes back to the page', async () => {
    const items: Array<NewsItem | null> = [null];
    setup(items);
    items[0] = back;
    fireEvent(window, new Event('focus'));
    expect(await screen.findByText(back.text)).toBeTruthy();
  });
});
