// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeTransport } from '../fake-transport';
import { placeAt } from '../places';
import { type DayDone, EndScreen } from './EndScreen';

const PLAN = { tabs: 3, stays: '1 tab stays: pinned.', text: 'Read\n- A', pages: 1 };
const order: string[] = [];
beforeEach(() => {
  order.length = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(
  options: { copy?: () => Promise<void>; done?: DayDone; answers?: Record<string, unknown> } = {}
) {
  const writeText = vi.fn(() => {
    order.push('copy');
    return options.copy?.() ?? Promise.resolve();
  });
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const f = fakeTransport({
    'day.plan': { ...PLAN, remindAt: 'never' },
    'day.end': () => {
      order.push('end');
      return { summary: 'Wrapped up.', step: 's1' };
    },
    ...options.answers,
  });
  const onHome = vi.fn();
  render(
    <EndScreen transport={f.transport} done={options.done} onBack={vi.fn()} onHome={onHome} />
  );
  return { ...f, onHome, writeText };
}
const wrapUp = async () => fireEvent.click(await screen.findByRole('button', { name: 'Wrap up' }));

it('copies before a tab closes, then puts the focus on Close and not on Undo', async () => {
  const { argsOf, writeText } = show();
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: ' here ' } });
  await wrapUp();
  await screen.findByText('Wrapped up. Your day is copied, ready to paste.');
  expect(order).toEqual(['copy', 'end']);
  expect(writeText).toHaveBeenCalledWith(PLAN.text);
  expect(argsOf('day.end')).toEqual([{ note: 'here', close: true, copied: true }]);
  expect(document.activeElement?.textContent).toBe('Close');
});

it('wraps up though Chrome refuses the copy, and says where the day is', async () => {
  const { argsOf } = show({ copy: () => Promise.reject(new Error('no')) });
  await wrapUp();
  await screen.findByText(/Could not copy your day. Type > and choose What I did today./);
  expect(argsOf('day.end')).toMatchObject([{ copied: false }]);
});

it('does only what is ticked', async () => {
  const { argsOf, writeText } = show();
  for (const box of await screen.findAllByRole('checkbox')) fireEvent.click(box);
  await wrapUp();
  await screen.findByText('Wrapped up.');
  expect(writeText).not.toHaveBeenCalled();
  expect(argsOf('day.end')).toEqual([{ note: '', close: false }]);
});

it('stays on the form when it fails', async () => {
  show({
    answers: {
      'day.end': () => {
        throw new Error('no');
      },
    },
  });
  await wrapUp();
  await screen.findByText(/That did not work/);
  expect(screen.queryByText('Done for today')).toBeNull();
});

it('in the full page, waits until the tabs are closed before it says so or offers Undo', async () => {
  let status = 'pending';
  show({
    done:
      placeAt('#day?step=s1&copied=no')?.sub?.kind === 'day' ? { step: 's1', copied: false } : {},
    answers: {
      'history.list': () => ({
        entries: [{ id: 's1', label: 'Wrapped up: 2 tabs saved', status }],
      }),
    },
  });
  await screen.findByText(/Saving and closing/);
  expect(screen.getByRole('button', { name: 'Undo' })).toHaveProperty('disabled', true);
  status = 'done';
  await screen.findByText(/^Wrapped up: 2 tabs saved. Could not copy your day/);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveProperty('disabled', false)
  );
});
