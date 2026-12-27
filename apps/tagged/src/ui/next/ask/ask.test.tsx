// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestPreview } from '../../../background/messages.request';
import { fakeTransport } from '../fake-transport';
import { AskScreen } from './AskScreen';

afterEach(cleanup);

const preview: RequestPreview = {
  choice: {
    command: 'close',
    target: '',
    value: '',
    when: '',
    allWindows: false,
    exclude: '',
    match: { words: ['recipe'], except: [], kinds: [] },
  },
  summary: 'Close 2 tabs with “recipe” in this window',
  items: [
    { title: 'Bread', detail: 'bread.example', tabId: 1 },
    { title: 'Soup', detail: 'soup.example', tabId: 2 },
    { title: 'Pinned recipe', detail: 'pin.example', kept: true },
  ],
  token: 't@1',
};
const shown = { status: 'preview', preview };
const done = { status: 'done', summary: 'Closed 2 tabs', step: 's1' };

function setup(answers: Record<string, unknown> = {}, start = 'close the recipe tabs') {
  const f = fakeTransport({
    'request.plan': shown,
    'request.run': done,
    'ai.cancel': {},
    ...answers,
  });
  const onDone = vi.fn();
  const onBack = vi.fn();
  render(<AskScreen transport={f.transport} start={start} onBack={onBack} onDone={onDone} />);
  const box = screen.getByRole('textbox', { name: 'What do you want done?' }) as HTMLInputElement;
  const type = (value: string) => fireEvent.change(box, { target: { value } });
  return { ...f, onDone, onBack, box, type };
}
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const doIt = () => screen.findByRole('button', { name: 'Do it' }) as Promise<HTMLButtonElement>;

describe('Say what you want done', () => {
  it('starts with examples; one of them fills the box and shows a preview', async () => {
    const { box, argsOf } = setup({}, '');
    expect(argsOf('request.plan')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'close duplicates' }));
    expect(box.value).toBe('close duplicates');
    await doIt();
    expect(argsOf('request.plan')).toEqual([
      { text: 'close duplicates', more: true, typing: true },
    ]);
    expect(screen.queryByText('Try one of these:')).toBeNull();
  });

  it('typing shows a preview without asking a model, once the typing stops', async () => {
    const { type, argsOf } = setup({}, '');
    for (const t of ['c', 'cl', 'close', 'close x']) type(t);
    await doIt();
    expect(argsOf('request.plan')).toEqual([{ text: 'close x', more: true, typing: true }]);
  });

  it('Enter reads the words again and may ask the AI; it never does it', async () => {
    const { box, argsOf } = setup();
    await doIt();
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(argsOf('request.plan')).toHaveLength(2));
    expect(argsOf('request.plan')[1]).toEqual({
      text: 'close the recipe tabs',
      more: true,
      requestId: expect.any(String),
    });
    expect(argsOf('request.run')).toEqual([]);
  });

  it('leaves out and puts back, counts again, and sends what was left out', async () => {
    const { argsOf, onDone } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Leave out: Bread' }));
    expect(screen.getByText(/^Close 1 tab with/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Put back: Bread' }));
    expect(screen.getByText(/^Close 2 tabs with/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Leave out: Soup' }));
    fireEvent.click(await doIt());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ text: 'Closed 2 tabs', step: 's1' }));
    expect(argsOf('request.run')).toEqual([{ choice: preview.choice, token: 't@1', skip: [2] }]);
  });

  it('with every tab left out there is nothing to do', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Leave out: Bread' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave out: Soup' }));
    expect((await doIt()).disabled).toBe(true);
  });

  it('what stays is named, and cannot be left out', async () => {
    setup();
    await doIt();
    expect(screen.getByText('Left alone: Pinned recipe')).toBeTruthy();
    expect(within(screen.getByLabelText('Tabs it would change')).queryByText(/Pinned/)).toBeNull();
  });

  it('new words take away the preview, what was left out, and an answer still on its way', async () => {
    let late: (v: unknown) => void = () => undefined;
    let n = 0;
    const { type, argsOf } = setup({
      'request.plan': () => {
        n += 1;
        return n === 2
          ? new Promise((r) => {
              late = r;
            })
          : shown;
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Leave out: Bread' }));
    type('close soup');
    expect(screen.queryByRole('button', { name: 'Do it' })).toBeNull();
    await waitFor(() => expect(n).toBe(2));
    type('close bread');
    await waitFor(() => expect(n).toBe(3));
    late({ status: 'refused', message: 'late' });
    fireEvent.click(await doIt());
    await waitFor(() => expect(argsOf('request.run')[0]).not.toHaveProperty('skip'));
    expect(screen.queryByText('late')).toBeNull();
  });

  it('stops the model when the words change, and when the screen is left', async () => {
    const { box, type, argsOf } = setup({
      'request.plan': (a: { typing?: boolean }) => (a.typing ? shown : new Promise(() => {})),
    });
    await doIt();
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    type('close other');
    const { requestId } = argsOf('request.plan')[1] as { requestId: string };
    expect(argsOf('ai.cancel')).toEqual([{ requestId }]);
    await doIt();
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    cleanup();
    expect(argsOf('ai.cancel')).toHaveLength(2);
  });

  it('runs once for a double click or a held Enter', async () => {
    const { argsOf } = setup({ 'request.run': () => new Promise(() => {}) });
    const go = await doIt();
    fireEvent.click(go, { detail: 2 });
    expect(argsOf('request.run')).toEqual([]);
    act(() => {
      go.click();
      go.click();
    });
    expect(argsOf('request.run')).toHaveLength(1);
    expect(fireEvent.keyDown(go, { key: 'Enter', repeat: true })).toBe(false);
  });

  it('many tabs: asks again with a button that waits, and keeps what was left out', async () => {
    const { argsOf, onDone } = setup({
      'request.run': (a: { commandConfirm?: string }) =>
        a.commandConfirm
          ? done
          : { status: 'confirm', summary: 'Close?', preview, commandConfirm: 'c@1' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Leave out: Soup' }));
    fireEvent.click(await doIt());
    const sure = (await screen.findByRole('button', {
      name: 'Yes, close 1 tab',
    })) as HTMLButtonElement;
    expect(sure.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /^Put back/ })).toBeNull();
    await wait(700);
    fireEvent.click(sure);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(argsOf('request.run')[1]).toMatchObject({ skip: [2], commandConfirm: 'c@1' });
  });

  it('says so when the tabs changed, and starts over with what to leave out', async () => {
    const { onDone } = setup({
      'request.run': { status: 'preview', changed: true, preview: { ...preview, token: 't@2' } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Leave out: Soup' }));
    fireEvent.click(await doIt());
    expect(await screen.findByText(/changed since, so nothing was done/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Leave out: Soup' })).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a follow-up question is answered with a click, which only previews', async () => {
    const { argsOf } = setup({
      'request.plan': (a: { choice?: unknown }) =>
        a.choice
          ? shown
          : {
              status: 'ask',
              question: 'When should they come back?',
              options: [{ label: 'Tomorrow', choice: preview.choice }],
            },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Tomorrow' }));
    await doIt();
    expect(argsOf('request.run')).toEqual([]);
  });

  it('explains words it does not know, nothing found, and what it refuses', async () => {
    const say = (message: string) => ({ status: 'closest', message, commands: [] });
    const { answers, type } = setup({ 'request.plan': say('Not sure what you meant.') });
    expect(await screen.findByText(/^I am not sure what that means/)).toBeTruthy();
    answers['request.plan'] = say('Nothing open matches that, so nothing would happen.');
    type('close zebra');
    expect(await screen.findByText(/^Nothing open matches that/)).toBeTruthy();
    answers['request.plan'] = { status: 'refused', message: 'This box cannot do that.' };
    type('delete my history');
    expect(await screen.findByText('This box cannot do that.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Do it' })).toBeNull();
  });

  it('says when it did not work, and can be tried again', async () => {
    const { answers, onDone } = setup({
      'request.run': () => {
        throw new Error('x');
      },
    });
    fireEvent.click(await doIt());
    expect((await screen.findByRole('alert')).textContent).toMatch(/did not work/);
    answers['request.run'] = done;
    fireEvent.click(await doIt());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});
