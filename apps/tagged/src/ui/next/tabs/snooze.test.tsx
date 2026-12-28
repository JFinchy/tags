// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { SnoozeScreen } from './SnoozeScreen';

afterEach(cleanup);
const TRIP = { kind: 'workspace', id: 'w' };

function setup(answers: Record<string, () => unknown> = {}, pinned = false) {
  const all: Record<string, () => unknown> = {
    'snooze.presets': () => ({ presets: [{ id: 'tomorrow', label: 'Tomorrow', at: 9e15 }] }),
    'snooze.waits': () => ({
      github: false,
      choices: [{ label: 'I switch to Trip', detail: 'Comes back', until: TRIP }],
    }),
    'snooze.create': () => ({ summary: 'Snoozed', result: { status: 'snoozed' } }),
    ...answers,
  };
  const send = vi.fn(async (op: string, _args: unknown) => all[op]?.());
  const did = { onBack: vi.fn(), onDone: vi.fn(), onGithub: vi.fn() };
  const target = { id: 'tab:1', tabId: 1, title: 'Cookies', open: true, pinned } as TabListItem;
  render(
    <SnoozeScreen transport={{ send } as unknown as PaletteTransport} targets={[target]} {...did} />
  );
  return { send, ...did };
}

it('waits for what was chosen, and leads to GitHub', async () => {
  const { send, onDone, onGithub } = setup();
  fireEvent.click(await screen.findByText('GitHub connected'));
  expect(onGithub).toHaveBeenCalled();
  fireEvent.click(screen.getByText('I switch to Trip'));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith('Snoozed'));
  expect(send).toHaveBeenCalledWith('snooze.create', { tabIds: [1], until: TRIP });
});

it('stays open with the reason when nothing was snoozed', async () => {
  const refused = { summary: 'You are in Trip already.', result: { status: 'refused' } };
  const { onDone } = setup({ 'snooze.create': () => refused });
  fireEvent.click(await screen.findByText('I switch to Trip'));
  expect((await screen.findByRole('alert')).textContent).toBe(refused.summary);
  expect(onDone).not.toHaveBeenCalled();
});

it('while presenting there are only times', async () => {
  setup({
    'snooze.waits': () => {
      throw new Error('held');
    },
  });
  expect(await screen.findByText('Tomorrow')).toBeTruthy();
  expect(screen.queryByText('Or until something happens')).toBeNull();
});

it('a pinned tab offers nothing to wait for', async () => {
  const { send } = setup({}, true);
  expect(await screen.findByText('Pinned tabs stay put. Unpin it first.')).toBeTruthy();
  expect(send).not.toHaveBeenCalledWith('snooze.waits', expect.anything());
});
