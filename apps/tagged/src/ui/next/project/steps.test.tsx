// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StepsAnswer } from '../../../background/messages.project';
import { fakeTransport } from '../fake-transport';
import { StepsScreen } from './StepsScreen';

afterEach(cleanup);

type Ok = Extract<StepsAnswer, { status: 'ok' }>;
const step = (n: number, done = false) => ({
  id: `s${n}`,
  text: `Do ${n}`,
  title: `Page ${n}`,
  url: `https://p${n}.example/a`,
  site: `p${n}.example`,
  done,
});
const answer = (more: Partial<Ok> = {}): Ok => ({
  status: 'ok',
  name: 'Push',
  steps: [step(1, true), step(2)],
  opens: 2,
  pages: [{ url: 'https://p3.example/', title: 'Page 3', site: 'p3.example' }],
  ...more,
});
function show(got: StepsAnswer, more = {}) {
  const fake = fakeTransport({ 'project.steps': got, ...more });
  const done = { onBack: vi.fn(), onSaid: vi.fn(), onLeft: vi.fn(), onEnded: vi.fn() };
  render(<StepsScreen transport={fake.transport} id="w" {...done} />);
  return { ...fake, ...done };
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const inputs = () => screen.getAllByRole('textbox') as HTMLInputElement[];

describe('steps', () => {
  it('before a run has nothing to tick, and says how many pages Start opens', async () => {
    const { argsOf, onLeft } = show(answer(), { 'project.start': { ok: true, summary: 'Yes' } });
    const start = await button('Start, and open 2 pages');
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(start);
    await waitFor(() => expect(onLeft).toHaveBeenCalled());
    expect(argsOf('project.start')).toEqual([{ id: 'w' }]);
  });

  it('says why it did not start, and stays', async () => {
    const no = { ok: false, summary: '“Other” is still going. Finish that one first.' };
    const { onSaid, onLeft } = show(answer(), { 'project.start': no });
    fireEvent.click(await button(/^Start/));
    await waitFor(() => expect(onSaid).toHaveBeenCalledWith(no.summary, undefined));
    expect(onLeft).not.toHaveBeenCalled();
  });

  it('during a run ticks, opens and stops, and tells how far it is', async () => {
    const { argsOf, onEnded } = show(answer({ startedAt: 1 }), {
      'project.tick': { ok: true, summary: '' },
      'project.end': { ok: true, summary: 'Stopped' },
    });
    const bar = await screen.findByRole('progressbar', { name: 'Steps done' });
    expect(bar.getAttribute('aria-valuenow')).toBe('1');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Do 2' }));
    await waitFor(() =>
      expect(argsOf('project.tick')).toEqual([{ id: 'w', step: 's2', on: true }])
    );
    await waitFor(() =>
      expect((screen.getByText('Stop here') as HTMLButtonElement).disabled).toBe(false)
    );
    fireEvent.click(await button('Stop here'));
    await waitFor(() => expect(onEnded).toHaveBeenCalled());
  });

  it('never says that it worked', async () => {
    show(answer({ startedAt: 1, steps: [step(1, true)] }));
    await button('Finish');
    expect(document.body.textContent).not.toMatch(/success|deployed|worked/i);
  });

  it('writes, moves and saves steps, in the order shown', async () => {
    const { argsOf } = show(answer(), { 'project.saveSteps': { ok: true, summary: 'Saved' } });
    fireEvent.click(await button('Edit steps'));
    const last = inputs()[2] as HTMLInputElement;
    fireEvent.change(last, { target: { value: 'New' } });
    fireEvent.click(await button('Move up: New'));
    expect(inputs().map((i) => i.value)).toEqual(['Do 1', 'New', 'Do 2']);
    fireEvent.click(await button('Save steps'));
    await waitFor(() => expect(argsOf('project.saveSteps')).toHaveLength(1));
    expect(argsOf('project.saveSteps')[0]).toEqual({
      id: 'w',
      steps: [
        { id: 's1', url: 'https://p1.example/a', text: 'Do 1' },
        { url: 'https://p3.example/', text: 'New' },
        { id: 's2', url: 'https://p2.example/a', text: 'Do 2' },
      ],
    });
  });

  it('starts with writing them when there are none, or says that there is no page', async () => {
    const { onBack } = show(answer({ steps: [], pages: [] }));
    await screen.findByText('Add a page to this workspace first.');
    fireEvent.click(await button('Back'));
    expect(onBack).toHaveBeenCalled();
  });

  it('says so when the workspace is gone', async () => {
    show({ status: 'gone' });
    await screen.findByText('That workspace is no longer there.');
  });
});
