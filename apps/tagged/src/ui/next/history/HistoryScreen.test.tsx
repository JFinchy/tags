// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeTransport } from '../fake-transport';
import { dayOf, HistoryScreen, touched } from './HistoryScreen';
import { flipLatest, type Step } from './latest';

afterEach(cleanup);
const NOW = new Date(2026, 11, 26, 12).getTime();
const HOUR = 3_600_000;
const step = (id: string, at: number, more: Partial<Step> = {}): Step =>
  ({ id, at, kind: 'x', label: `Step ${id}`, status: 'done', parts: [], ...more }) as Step;
const open = (entries: Step[], more: Record<string, unknown> = {}) => {
  const t = fakeTransport({ 'history.list': { entries }, ...more });
  render(<HistoryScreen transport={t.transport} onBack={() => {}} now={NOW} />);
  return t;
};

describe('the History screen', () => {
  it('groups by day, also across midnight', async () => {
    open([step('a', NOW), step('b', NOW - 13 * HOUR), step('c', NOW - 60 * HOUR)]);
    const today = await screen.findByRole('region', { name: 'Today' });
    expect(within(today).getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Yesterday' }).textContent).toContain('Step b');
    expect(dayOf(NOW - 60 * HOUR, NOW)).toMatch(/December 23|23 December|December 24|24 December/);
  });
  it('undoes the step that was pressed, not the newest, and reads the list again', async () => {
    const t = open([step('a', NOW), step('b', NOW - 1)], {
      'history.undo': { ok: true, status: 'undone', notes: [] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Undo: Step b' }));
    await screen.findByText('Undone: Step b');
    expect(t.argsOf('history.undo')).toEqual([{ id: 'b' }]);
    expect(t.argsOf('history.list')).toHaveLength(2);
  });
  it('an undone step is done again, not undone twice', async () => {
    const t = open([step('a', NOW, { status: 'undone' })], {
      'history.redo': { ok: true, status: 'done', notes: [] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Do again: Step a' }));
    await screen.findByText('Done again: Step a');
    expect(t.argsOf('history.redo')).toEqual([{ id: 'a' }]);
  });
  it('says what was left alone, each reason once', async () => {
    open([step('a', NOW)], {
      'history.undo': {
        ok: false,
        status: 'partial',
        notes: ['You changed it since.', 'You changed it since.'],
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: /^Undo/ }));
    await screen.findByText('Only partly undone: Step a. You changed it since.');
  });
  it('reads the list again after a failure too', async () => {
    const t = open([step('a', NOW)]);
    fireEvent.click(await screen.findByRole('button', { name: /^Undo/ }));
    await screen.findByText(/did not work/);
    expect(t.argsOf('history.list')).toHaveLength(2);
  });
  it('clears only on the second press, and moving away takes the question back', async () => {
    const t = open([step('a', NOW)], { 'history.clear': { cleared: 1 } });
    const clear = await screen.findByRole('button', { name: 'Clear History' });
    fireEvent.click(clear);
    fireEvent.blur(clear);
    fireEvent.click(clear);
    expect(t.argsOf('history.clear')).toHaveLength(0);
    fireEvent.click(clear);
    await waitFor(() => expect(t.argsOf('history.clear')).toHaveLength(1));
  });
  it('says when the list is cut off, and what to do when it is empty', async () => {
    open(Array.from({ length: 200 }, (_, i) => step(`${i}`, NOW - i)));
    expect(await screen.findByText(/The latest 200 are listed/)).toBeTruthy();
    cleanup();
    open([]);
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear History' })).toBeNull();
  });
  it('names the pages of a step once, whatever shape it has', () => {
    const parts = [{ title: 'A' }, { url: 'https://b' }, { title: 'A' }, null, 3, { title: 7 }].map(
      (payload) => ({ payload })
    );
    expect(touched(step('a', 0, { parts: parts as never }))).toEqual(['A', 'https://b']);
  });
});

describe('⌘Z and ⌘⇧Z', () => {
  const ok = { ok: true, status: 'done', notes: [] };
  it('undo skips undone steps; redo takes the one undone last, not the newest', async () => {
    const entries = [
      step('new', 9, { status: 'undone', undoneAt: 10 }),
      step('mid', 8, { status: 'undone', undoneAt: 20 }),
      step('old', 7),
    ];
    const t = fakeTransport({
      'history.list': { entries },
      'history.undo': ok,
      'history.redo': ok,
    });
    await flipLatest(t.transport, true);
    await flipLatest(t.transport, false);
    expect(t.argsOf('history.undo')).toEqual([{ id: 'old' }]);
    expect(t.argsOf('history.redo')).toEqual([{ id: 'mid' }]);
  });
  it('says so when there is nothing', async () => {
    const t = fakeTransport({ 'history.list': { entries: [] } });
    expect(await flipLatest(t.transport, true)).toBe('Nothing left to undo.');
    expect(await flipLatest(t.transport, false)).toBe('Nothing to put back.');
  });
});

it('a step that can no longer be undone says so, and ⌘Z goes past it', async () => {
  const gone = step('a', NOW, { gone: true });
  const t = open([gone, step('b', NOW - 1)], {
    'history.undo': { ok: true, status: 'undone', notes: [] },
  });
  expect(await screen.findByText('This can no longer be undone.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo: Step a' })).toBeNull();
  expect(await flipLatest(t.transport, true)).toBe('Undone: Step b');
});
