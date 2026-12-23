// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import type { PaletteTransport } from './runtime-client';
import { draftOf, resolutionLines, ruleOf, SitesView } from './SitesView';

afterEach(cleanup);

function transport(seed: MessageMap['sites.list']['result']['rules'] = [], invalid = 0) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const rules = [...seed];
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'sites.list') return { rules, localOnly: [], syncOk: true, invalid } as never;
      if (op === 'sites.matchCount') {
        const p = (args as { pattern: string }).pattern;
        return (
          p === 'bad'
            ? { ok: false, error: 'Not a valid pattern', count: 0 }
            : { ok: true, count: 2 }
        ) as never;
      }
      if (op === 'sites.save') {
        const a = args as { rule: { pattern: string }; description?: string };
        rules.push({
          id: 'r1',
          ...a.rule,
          description: a.description ?? '',
          createdAt: 1,
          updatedAt: 1,
        } as never);
        return { rule: rules[0], synced: true } as never;
      }
      if (op === 'sites.resolve') {
        return {
          fields: {
            defaultTags: ['work'],
            duplicateAction: 'flag',
            duplicateMatch: 'ignore-hash',
            shelf: 'fast',
            memory: 'chrome',
            private: false,
          },
          sources: { defaultTags: 'r1', shelf: 'r1' },
          matched: [{ id: 'r1', pattern: 'docs.test' }],
          private: false,
        } as never;
      }
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls };
}

describe('SitesView', () => {
  it('shows "matches N open tabs" while typing, blocks an invalid pattern, saves a rule', async () => {
    const { t, calls } = transport();
    render(<SitesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add rule' }));
    const input = screen.getByLabelText(/Pattern/);
    fireEvent.change(input, { target: { value: 'bad' } });
    await waitFor(() =>
      expect(screen.getByTestId('match-count').textContent).toMatch(/not a valid/i)
    );
    expect((screen.getByRole('button', { name: 'Save rule' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.change(input, { target: { value: 'docs.test' } });
    await waitFor(() =>
      expect(screen.getByTestId('match-count').textContent).toBe('Matches 2 open tabs')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save rule' }));
    await waitFor(() => expect(screen.getAllByTestId('site-rule')).toHaveLength(1));
    expect(calls.find((c) => c.op === 'sites.save')?.args).toMatchObject({
      rule: { pattern: 'docs.test' },
    });
  });

  it('warns when stored rules were ignored', async () => {
    const { t } = transport([], 2);
    render(<SitesView transport={t} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/2 stored rules/));
  });

  it('"Which rule applies?" names the rule behind each field', async () => {
    const { t } = transport([
      { id: 'r1', pattern: 'docs.test', description: '', createdAt: 1, updatedAt: 1 } as never,
    ]);
    render(<SitesView transport={t} />);
    fireEvent.change(await screen.findByLabelText('Web address to check'), {
      target: { value: 'https://docs.test/a' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const box = await screen.findByTestId('resolution');
    expect(box.textContent).toMatch(/Shelf: fast \(rule docs\.test\)/);
    expect(box.textContent).toMatch(/Duplicates: flag \(your global setting\)/);
  });

  it('opens the editor pre-filled when started from the palette (#sites?add=)', async () => {
    const { t } = transport();
    render(<SitesView transport={t} initialPattern="github.com" />);
    expect(((await screen.findByLabelText(/Pattern/)) as HTMLInputElement).value).toBe(
      'github.com'
    );
  });

  it('draft helpers: blank fields are omitted, tags are cleaned', () => {
    expect(
      ruleOf({
        ...draftOf({
          id: 'x',
          pattern: 'a.test',
          description: '',
          createdAt: 1,
          updatedAt: 1,
        } as never),
        tags: '#work, ref ,',
        shelf: 'never',
      })
    ).toEqual({
      pattern: 'a.test',
      defaultTags: ['work', 'ref'],
      shelf: 'never',
    });
    expect(
      resolutionLines(
        {
          fields: {
            defaultTags: [],
            duplicateAction: 'allow',
            duplicateMatch: 'exact',
            shelf: 'default',
            memory: 'chrome',
            private: true,
          },
          sources: {},
          matched: [],
          private: true,
        } as never,
        []
      )[5]
    ).toBe('Private: yes (your global setting)');
  });
});

describe('the built-in auto-tags rule', () => {
  const builtin = {
    id: 'builtin-auto-tags',
    pattern: '*.*',
    autoTags: true,
    description: '',
    createdAt: 0,
    updatedAt: 0,
  };
  it('Delete does not claim success; it offers to turn it off', async () => {
    const { t, calls } = transport([builtin as never]);
    const real = t.send.bind(t);
    t.send = (async (op: MessageOp, args: never) =>
      op === 'sites.delete' ? { deleted: false } : real(op, args)) as typeof t.send;
    render(<SitesView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText(/cannot be deleted/);
    expect(screen.queryByText(/Removed the rule/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Turn auto-tags off' }));
    await screen.findByText(/is off/);
    expect(calls.find((c) => c.op === 'sites.save')?.args).toMatchObject({
      id: 'builtin-auto-tags',
      rule: { pattern: '*.*', autoTags: false },
    });
  });
  it('editing a rule keeps its autoTags opt-out', () => {
    expect(ruleOf(draftOf({ ...builtin, autoTags: false } as never))).toMatchObject({
      autoTags: false,
    });
  });
});
