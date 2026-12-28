// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AboutAnswer } from '../../../background/messages.about';
import { fakeTransport } from '../fake-transport';
import { AboutScreen } from './AboutScreen';

afterEach(cleanup);

const item = (n: number, sure: boolean) => ({
  url: `https://p${n}.example/`,
  title: `Page ${n}`,
  site: `p${n}.example`,
  why: sure ? 'Also tagged #auth' : 'Similar title',
  sure,
  open: false,
});
const answer = (items = [item(1, true), item(2, false)], github = true): AboutAnswer => ({
  status: 'ok',
  page: { url: 'https://me.example/a', title: 'Me', site: 'me.example' },
  github,
  name: 'Me',
  items,
});
function show(got: AboutAnswer, more = {}) {
  const fake = fakeTransport({ 'about.get': got, ...more });
  const done = { onBack: vi.fn(), onGithub: vi.fn(), onOpened: vi.fn(), onMade: vi.fn() };
  render(<AboutScreen transport={fake.transport} {...done} />);
  return { ...fake, ...done };
}
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('Everything about this', () => {
  it('ticks only the strong ones, and does nothing until a button is pressed', async () => {
    const { send } = show(answer());
    expect(((await screen.findByLabelText(/Page 1/)) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/Page 2/) as HTMLInputElement).checked).toBe(false);
    expect(send.mock.calls.map(([op]) => op)).toEqual(['about.get']);
  });

  it('counts the page itself, and has nothing to press with nothing ticked', async () => {
    show(answer());
    fireEvent.click(await screen.findByLabelText(/Page 2/));
    screen.getByRole('button', { name: 'Make a workspace with 3' });
    fireEvent.click(screen.getByLabelText(/Page 1/));
    fireEvent.click(screen.getByLabelText(/Page 2/));
    for (const name of [/Make a workspace/, /Just open/])
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends exactly what is ticked', async () => {
    const { argsOf, onOpened } = show(answer(), { 'about.open': { summary: 'Opened', step: 's' } });
    await screen.findByLabelText(/Page 1/);
    press(/Just open 1 page/);
    await vi.waitFor(() => expect(onOpened).toHaveBeenCalledWith('Opened', 's'));
    expect(argsOf('about.open')).toEqual([
      { url: 'https://me.example/a', pages: ['https://p1.example/'] },
    ]);
  });

  it('stays and says why when the name cannot be used', async () => {
    const { onMade } = show(answer(), { 'about.keep': { summary: 'Give it a name first.' } });
    await screen.findByLabelText(/Page 1/);
    press(/Make a workspace/);
    await screen.findByText('Give it a name first.');
    expect(onMade).not.toHaveBeenCalled();
  });

  it('points to GitHub when it is not connected, also with nothing found', async () => {
    const { onGithub } = show(answer([], false));
    await screen.findByText(/Nothing else goes with this page yet/);
    expect(screen.queryByRole('button', { name: /Make a workspace/ })).toBeNull();
    press(/^GitHub$/);
    expect(onGithub).toHaveBeenCalled();
  });

  it('says why it cannot look at a private page', async () => {
    show({ status: 'none', why: 'Private.' });
    await screen.findByText('Private.');
  });
});
