// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaggedApp } from './TaggedApp';

afterEach(cleanup);

const choice = {
  command: 'suspend',
  target: 'site',
  value: 'github.com',
  when: '',
  allWindows: false,
};
const preview = {
  choice,
  summary: 'Suspend 2 tabs from github.com in this window',
  items: [{ title: 'Repo A', detail: 'github.com' }],
  token: 't@1',
};
const COMMANDS = [
  { id: 'open-shelf', title: 'Open Shelf', subtitle: 's' },
  { id: 'do-this', title: 'Do this…', subtitle: 's' },
];

type Reply = unknown | ((args: unknown) => unknown);
function setup(
  replies: Record<string, Reply> = {},
  palette: { results(): unknown[]; meaning?: unknown[] } = { results: () => [] }
) {
  const sent: Array<[string, unknown]> = [];
  const transport = {
    send: vi.fn(async (op: string, args: unknown) => {
      sent.push([op, args]);
      if (op === 'palette.query') {
        return { query: {}, results: palette.results(), tagColors: {} };
      }
      if (op === 'meaning.query') {
        await new Promise((r) => setTimeout(r, 40));
        return { results: palette.meaning ?? [], terms: ['close'] };
      }
      if (op === 'commands.list') return { commands: COMMANDS };
      if (op === 'snooze.presets') return { presets: [], badge: 0 };
      if (op === 'tags.suggest') return [];
      const reply = replies[op];
      return typeof reply === 'function' ? reply(args) : reply;
    }),
  };
  render(<TaggedApp transport={transport as never} />);
  const box = screen.getByRole('combobox');
  const asked = () => sent.filter(([op]) => op.startsWith('request.'));
  return { box, sent, asked };
}
const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const row = () => screen.queryByRole('button', { name: /^›?\s*Do this/ });
const settled = () => new Promise((r) => setTimeout(r, 60));

describe('the "Do this…" box', () => {
  it('never asks while typing, and offers the row only for a request', async () => {
    const { box, asked } = setup();
    for (const text of ['c', 'close', 'close git', 'close github tabs']) {
      type(box, text);
      await settled();
    }
    expect(row()).toBeTruthy();
    expect(asked()).toEqual([]);
    type(box, 'github');
    await waitFor(() => expect(row()).toBeNull());
  });

  it('plans on Enter on the row, and runs only on the button', async () => {
    const { box, asked } = setup({
      'request.plan': { status: 'preview', preview, withoutAi: true },
      'request.run': { status: 'done', summary: 'Suspended 2 tabs' },
    });
    type(box, 'suspend github.com tabs');
    await waitFor(() => expect(row()?.dataset.active).toBe('true'));
    await settled();
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByText(preview.summary);
    expect(screen.getByText('Repo A')).toBeTruthy();
    expect(screen.getByText('Suggested without AI')).toBeTruthy();

    // Enter again, in either field, only plans again.
    fireEvent.keyDown(box, { key: 'Enter' });
    const field = screen.getByLabelText('What do you want done?');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.submit(field.closest('form') as HTMLFormElement);
    await screen.findByText(preview.summary);
    expect(asked().filter(([op]) => op === 'request.run')).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Do it' }));
    await screen.findByText('Suspended 2 tabs');
    expect(asked().at(-1)).toEqual(['request.run', { choice, token: 't@1' }]);
  });

  it('drops the preview when the words change, and does not ask again until Enter', async () => {
    const { asked } = setup({ 'request.plan': { status: 'preview', preview } });
    type(screen.getByRole('combobox'), '>');
    fireEvent.click(await screen.findByRole('option', { name: /Do this/ }));
    const field = await screen.findByLabelText('What do you want done?');
    type(field, 'suspend github');
    fireEvent.submit(field.closest('form') as HTMLFormElement);
    await screen.findByRole('button', { name: 'Do it' });
    const before = asked().length;
    type(field, 'suspend github and more');
    await settled();
    expect(asked()).toHaveLength(before);
    expect(screen.queryByRole('button', { name: 'Do it' })).toBeNull();
  });

  it('a suggested normal command is searched for, not run', async () => {
    const { sent } = setup({
      'request.plan': {
        status: 'closest',
        message: 'Not sure what you meant.',
        commands: [{ id: 'open-shelf', title: 'Open Shelf' }],
      },
    });
    const box = screen.getByRole('combobox') as HTMLInputElement;
    type(box, 'show me the shelf thing');
    await waitFor(() => expect(row()).toBeTruthy());
    fireEvent.click(row() as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Shelf' }));
    expect(box.value).toBe('> Open Shelf');
    expect(sent.filter(([op]) => op === 'commands.run')).toEqual([]);
  });
});

const saved = (name: string) => ({
  kind: 'archive' as const,
  key: `page:${name}`,
  page: {
    key: name,
    url: `https://x.example/${name}`,
    title: name,
    tagIds: [],
    createdAt: 1,
    updatedAt: 1,
    retrievals: 0,
  },
  tagNames: [],
  shelved: false,
  score: 0,
});
const picked = () =>
  document.getElementById(screen.getByRole('combobox').getAttribute('aria-activedescendant') ?? '');
const later = () => new Promise((r) => setTimeout(r, 260));

describe('a highlighted row', () => {
  it('stays on "Do this…" when meaning results arrive late, with no keyword hit', async () => {
    const { box, sent } = setup(
      { 'request.plan': { status: 'preview', preview } },
      { results: () => [], meaning: [saved('late')] }
    );
    type(box, 'close old tabs');
    await screen.findByText('late');
    await later();
    expect(picked()?.textContent).toContain('Do this');
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByText(preview.summary);
    expect(sent.filter(([op]) => op === 'results.open')).toEqual([]);
  });

  it('stays on "Do this…" after the user arrowed to it', async () => {
    const { box } = setup({}, { results: () => [saved('first')], meaning: [saved('late')] });
    type(box, 'close old tabs');
    await waitFor(() => expect(row()).toBeTruthy());
    await waitFor(() => expect(picked()?.textContent).toContain('first'));
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    await screen.findByText('late');
    expect(picked()?.textContent).toContain('Do this');
  });

  it('stays on the row the user picked when the list is read again', async () => {
    let results = [saved('first'), saved('second')];
    const { box } = setup(
      {
        'request.plan': { status: 'preview', preview },
        'request.run': () => {
          results = [saved('newer'), saved('first'), saved('second')];
          return { status: 'done', summary: 'Done', closeSurface: true };
        },
      },
      { results: () => results }
    );
    type(box, 'close old tabs');
    await screen.findByText('second');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(picked()?.textContent).toContain('second');
    fireEvent.click(row() as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Do it' }));
    await screen.findByText('newer');
    fireEvent.keyDown(screen.getByLabelText('What do you want done?'), { key: 'Escape' });
    await waitFor(() => expect(picked()?.textContent).toContain('second'));
  });

  it('does nothing on Enter before the results for these words are in', async () => {
    const { box, asked } = setup();
    type(box, 'close old tabs');
    await waitFor(() => expect(row()?.dataset.active).toBe('true'));
    type(box, 'close older tabs');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.queryByLabelText('What do you want done?')).toBeNull();
    expect(asked()).toEqual([]);
  });
});

const closing = {
  ...preview,
  choice: { ...choice, command: 'close' },
  summary: 'Close 11 tabs in this window. Keeps 1 from github.com',
  items: [
    ...Array.from({ length: 10 }, (_, i) => ({ title: `Tab ${i}`, detail: 'a.example' })),
    { title: 'Far', detail: 'far.example', elsewhere: true },
    { title: 'Kept repo', detail: 'github.com', kept: true },
  ],
};
const confirming = {
  status: 'confirm',
  summary: 'Close 11 tabs?',
  preview: { ...closing, token: 't@2' },
  commandConfirm: 'c@1',
};

async function openPreview(replies: Record<string, Reply>) {
  const made = setup({ 'request.plan': { status: 'preview', preview: closing }, ...replies });
  type(made.box, 'close old tabs');
  await waitFor(() => expect(row()).toBeTruthy());
  fireEvent.click(row() as HTMLElement);
  await screen.findByText(closing.summary);
  const runs = () => made.asked().filter(([op]) => op === 'request.run');
  return { ...made, runs };
}
const button = (name: RegExp | string) =>
  screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

describe('closing from the box', () => {
  it('heads what is kept and what is in other windows', async () => {
    await openPreview({});
    const kept = screen.getByRole('list', { name: 'Kept' });
    expect(kept.textContent).toContain('Kept repo');
    expect(screen.getByRole('list', { name: 'Other windows' }).textContent).toContain('Far');
    expect(screen.getByRole('list', { name: 'Affected items' }).textContent).not.toMatch(
      /Far|Kept repo/
    );
  });

  it('asks again with another button, elsewhere, that waits', async () => {
    const { runs } = await openPreview({ 'request.run': confirming });
    const first = button('Do it') as HTMLButtonElement;
    // Enter never presses a close button.
    expect(fireEvent.keyDown(first, { key: 'Enter' })).toBe(false);
    fireEvent.click(first);
    await screen.findByText('Close 11 tabs?');
    const second = button('Yes, close 11 tabs') as HTMLButtonElement;
    expect(second).not.toBe(first);
    expect(button('Do it')).toBeNull();
    const items = screen.getByRole('list', { name: 'Affected items' });
    expect(second.compareDocumentPosition(items) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(second.disabled).toBe(true);
    fireEvent.click(second);
    await wait(300);
    expect(second.disabled).toBe(true);
    expect(runs()).toHaveLength(1);
    await wait(400);
    expect(second.disabled).toBe(false);
    expect(fireEvent.keyDown(second, { key: 'Enter' })).toBe(false);
    fireEvent.click(second);
    await waitFor(() => expect(runs()).toHaveLength(2));
    expect(runs()[1]?.[1]).toEqual({ choice: closing.choice, token: 't@2', commandConfirm: 'c@1' });
  });

  it('ignores the second click of a double click', async () => {
    const { runs } = await openPreview({ 'request.run': confirming });
    fireEvent.click(button('Do it') as HTMLElement, { detail: 2 });
    await settled();
    expect(runs()).toEqual([]);
  });

  it('goes back to the first step when things changed, and says what', async () => {
    const changed = {
      status: 'preview',
      changed: true,
      preview: {
        ...closing,
        summary: 'Close 11 tabs in this window. Keeps 2 from github.com',
        items: [...closing.items.slice(1), { title: 'Newcomer', detail: 'new.example' }],
        token: 't@3',
      },
    };
    let n = 0;
    await openPreview({ 'request.run': () => (n++ === 0 ? confirming : changed) });
    fireEvent.click(button('Do it') as HTMLElement);
    await screen.findByText('Close 11 tabs?');
    await wait(700);
    fireEvent.click(button('Yes, close 11 tabs') as HTMLElement);
    await screen.findByText(/Things changed/);
    const said = screen.getByText(/Things changed/).closest('output')?.textContent;
    expect(said).toContain('Added: Newcomer');
    expect(said).toContain('No longer there: Tab 0');
    expect(button(/^Yes/)).toBeNull();
    expect(button('Do it')).toBeTruthy();
  });

  it('runs once for two clicks that land before the page redraws', async () => {
    const { runs } = await openPreview({ 'request.run': () => new Promise(() => {}) });
    const go = button('Do it') as HTMLElement;
    act(() => {
      go.click();
      go.click();
    });
    expect(runs()).toHaveLength(1);
  });

  it('cancels the model call when the words change', async () => {
    const { box, asked, sent } = setup({ 'request.plan': () => new Promise(() => {}) });
    type(box, 'close old tabs');
    await waitFor(() => expect(row()).toBeTruthy());
    fireEvent.click(row() as HTMLElement);
    await waitFor(() => expect(asked()).toHaveLength(1));
    type(screen.getByLabelText('What do you want done?'), 'close new tabs');
    const id = (asked()[0]?.[1] as { requestId: string }).requestId;
    expect(sent.at(-1)).toEqual(['ai.cancel', { requestId: id }]);
  });
});

describe('the preview', () => {
  it('says which words were ignored', async () => {
    await openPreview({
      'request.plan': {
        status: 'preview',
        preview: { ...closing, choice: { ...closing.choice, ignored: 'boring old' } },
      },
    });
    expect(screen.getByText('Ignored: boring old')).toBeTruthy();
  });
});

describe('Enter on "Do it"', () => {
  it.each(['close', 'stash', 'snooze', 'suspend'])('does not press it for %s', async (command) => {
    await openPreview({
      'request.plan': {
        status: 'preview',
        preview: { ...closing, choice: { ...closing.choice, command } },
      },
    });
    expect(fireEvent.keyDown(button('Do it') as HTMLElement, { key: 'Enter' })).toBe(false);
  });

  it('does press it for a command that closes and unloads nothing', async () => {
    await openPreview({
      'request.plan': {
        status: 'preview',
        preview: { ...closing, choice: { ...closing.choice, command: 'group' } },
      },
    });
    expect(fireEvent.keyDown(button('Do it') as HTMLElement, { key: 'Enter' })).toBe(true);
  });
});
