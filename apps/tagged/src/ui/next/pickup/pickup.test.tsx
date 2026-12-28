// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PickupView } from '../../../background/messages.pickup';
import type { PaletteTransport } from '../../runtime-client';
import { NextApp } from '../next';

// Loaded once before, so that the first test does not wait for all of them.
beforeAll(() => import('../small').then(() => undefined));

let view: PickupView;
let presenting: boolean;
let sent: Array<[string, unknown]>;
const transport: PaletteTransport = {
  send: vi.fn(async (op: string, args: Record<string, unknown>) => {
    sent.push([op, args]);
    if (op === 'presenting.get') return { on: presenting, mode: 'only', keepId: 'w', hideIds: [] };
    if (op === 'workspaces.list') return { workspaces: [], tagColors: {}, renames: [] };
    if (op === 'workspaces.pickup') {
      if (presenting) throw new Error('Not shown while you present.');
      return view;
    }
    if (op === 'workspaces.pickupHide') {
      const { [args.card as 'ask' | 'back']: _, ...rest } = view;
      view = rest;
      return { done: true };
    }
    if (op === 'workspaces.note') {
      view = {};
      return { summary: args.note ? 'Saved.' : 'Cleared the note', step: 's1' };
    }
    return {};
  }) as unknown as PaletteTransport['send'],
};
const start = () =>
  render(<NextApp surface="popover" transport={transport} onUseOld={async () => undefined} />);
const ops = (op: string) => sent.filter(([o]) => o === op).map(([, a]) => a);

beforeEach(() => {
  sent = [];
  presenting = false;
  view = {};
});
afterEach(cleanup);

describe('the cards of a workspace (tags-qza8)', () => {
  it('asks, saves what was typed with Enter, and offers Undo', async () => {
    view = { ask: { id: 'w', name: 'Client site', note: 'Old' } };
    start();
    const input = await screen.findByLabelText<HTMLInputElement>(/You left Client site/);
    expect(input.value).toBe('Old');
    // It must not take the typing: the search is what people come for.
    expect(document.activeElement).not.toBe(input);
    fireEvent.change(input, { target: { value: 'Next' } });
    fireEvent.submit(input.form as HTMLFormElement);
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(ops('workspaces.note')).toEqual([{ id: 'w', note: 'Next', card: 'ask' }]);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(screen.queryByLabelText(/You left/)).toBeNull();
  });

  it('Escape in the note skips it and leaves the dialog open', async () => {
    view = { ask: { id: 'w', name: 'Client site' } };
    start();
    const input = await screen.findByLabelText(/You left Client site/);
    input.focus();
    await act(async () => void fireEvent.keyDown(input, { key: 'Escape' }));
    await waitFor(() => expect(screen.queryByLabelText(/You left/)).toBeNull());
    expect(ops('workspaces.pickupHide')).toEqual([{ card: 'ask' }]);
    expect(ops('popover.close')).toEqual([]);
  });

  it('welcomes back with the note as plain words, and news without a note', async () => {
    view = {
      back: { id: 'w', name: 'Client site', when: 'yesterday', note: 'Try <b>it</b>', news: [] },
    };
    start();
    expect(await screen.findByText(/Try <b>it<\/b>/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done with this note' }));
    await waitFor(() => expect(screen.queryByText(/Welcome back/)).toBeNull());
    expect(ops('workspaces.note')).toEqual([{ id: 'w', note: '', card: 'back' }]);
    cleanup();
    view = { back: { id: 'w', name: 'X', when: 'yesterday', news: ['pull request 2 was merged'] } };
    start();
    expect(await screen.findByText(/Since then: pull request 2 was merged/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done with this note' })).toBeNull();
  });

  it('is not there while presenting, also when it was on screen', async () => {
    view = { ask: { id: 'w', name: 'Holiday', note: 'secret' } };
    start();
    await screen.findByLabelText(/You left Holiday/);
    cleanup();
    presenting = true;
    start();
    await screen.findByRole('button', { name: 'Presenting' });
    await waitFor(() => expect(ops('workspaces.pickup').length).toBeGreaterThan(1));
    expect(document.body.textContent).not.toMatch(/Holiday/);
    expect(document.body.innerHTML).not.toMatch(/secret/);
  });
});
