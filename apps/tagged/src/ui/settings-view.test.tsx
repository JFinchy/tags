// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import { queryOf, routeOf } from './FullTabShell';
import type { PaletteTransport } from './runtime-client';
import { CLEAR_CONFIRM_MS, describeStats, SettingsView } from './SettingsView';

afterEach(cleanup);

type Stats = MessageMap['retrieval.stats']['result'];
const stats = (over: Partial<Stats> = {}): Stats => ({
  thisWeek: 3,
  recent: [0, 1, 4, 3].map((count, i) => ({ weekStart: `w${i}`, label: `L${i}`, count })) as never,
  streak: 4,
  enabled: true,
  ...over,
});

function transport(initial: Stats = stats()) {
  const calls: Array<{ op: string; args: unknown }> = [];
  const settings = {
    tags: { domainSuggestions: true, titleTags: false },
    search: { retrievalCounter: true },
    look: {},
  };
  let current = initial;
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'settings.get') return settings as never;
      if (op === 'settings.set') {
        const a = args as MessageMap['settings.set']['args'];
        Object.assign(settings[a.section], a.patch);
        return settings as never;
      }
      if (op === 'retrieval.stats') return current as never;
      if (op === 'duplicates.get') {
        return {
          settings: { action: 'flag', match: 'ignore-hash' },
          noTwins: { installed: false, dedupeEnabled: false },
        } as never;
      }
      if (op === 'duplicates.refresh') {
        return { noTwins: { installed: false, dedupeEnabled: false } } as never;
      }
      if (op === 'adopt.tree') return { folders: [] } as never;
      if (op === 'adopt.get') {
        return {
          selection: { all: false, folderIds: [] },
          progress: { state: 'idle', done: 0, total: 0 },
        } as never;
      }
      if (op === 'dev.list') return { items: [] } as never;
      if (op === 'setup.save') return { step: 0, status: 'active' } as never;
      if (op === 'retrieval.clear') {
        current = stats({ thisWeek: 0, streak: 0 });
        return { cleared: true } as never;
      }
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls };
}

describe('Run setup again', () => {
  it('starts at the first step, and only then moves to the setup', async () => {
    window.location.hash = '#settings';
    const { t, calls } = transport();
    render(<SettingsView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run setup again' }));
    await waitFor(() => expect(window.location.hash).toBe('#setup'));
    expect(calls.filter((c) => c.op === 'setup.save').map((c) => c.args)).toEqual([
      { step: 0, status: 'active' },
    ]);
    window.location.hash = '';
  });
});

describe('routes', () => {
  it('routeOf knows settings; queryOf reads #search?q= and nothing else', () => {
    expect(routeOf('#settings')).toBe('settings');
    expect(routeOf('#search?q=react')).toBe('search');
    expect(queryOf('#search?q=react%20hooks%20%23x')).toBe('react hooks #x');
    expect(queryOf('#search?q=a%26b')).toBe('a&b');
    expect(queryOf('#search')).toBe('');
    expect(queryOf('#shelf?q=x')).toBe('');
    expect(queryOf('')).toBe('');
    expect(queryOf(`#search?q=${'x'.repeat(900)}`)).toHaveLength(500);
  });
});

describe('describeStats', () => {
  it('reads "3 this week · 4-week streak" and drops the streak at zero', () => {
    expect(describeStats(stats())).toBe('3 this week · 4-week streak');
    expect(describeStats(stats({ streak: 0, thisWeek: 1 }))).toBe('1 this week');
  });
});

describe('SettingsView', () => {
  it('shows the Tags, Search and Data cards with the stats copy', async () => {
    render(<SettingsView transport={transport().t} />);
    expect(await screen.findByRole('heading', { name: 'Tags' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Search' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Data' })).toBeTruthy();
    expect(screen.getByTestId('retrieval-stats').textContent).toBe('3 this week · 4-week streak');
  });

  it('toggling the retrieval counter writes only the search section', async () => {
    const { t, calls } = transport();
    render(<SettingsView transport={t} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Count pages I find again/ }));
    await waitFor(() =>
      expect(calls.filter((c) => c.op === 'settings.set')).toEqual([
        { op: 'settings.set', args: { section: 'search', patch: { retrievalCounter: false } } },
      ])
    );
  });

  it('toggling domain suggestions writes only the tags section', async () => {
    const { t, calls } = transport();
    render(<SettingsView transport={t} />);
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /Suggest tags from the same site/ })
    );
    await waitFor(() =>
      expect(calls.filter((c) => c.op === 'settings.set')).toEqual([
        { op: 'settings.set', args: { section: 'tags', patch: { domainSuggestions: false } } },
      ])
    );
  });

  it('the #tags in titles toggle writes only the tags section and says how many titles changed', async () => {
    const { t, calls } = transport();
    render(<SettingsView transport={t} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Show tags in bookmark titles/ }));
    await waitFor(() =>
      expect(calls.filter((c) => c.op === 'settings.set')).toEqual([
        { op: 'settings.set', args: { section: 'tags', patch: { titleTags: true } } },
      ])
    );
    expect(screen.getByText(/never renamed; their tags stay on this device/)).toBeTruthy();
  });

  it('Clear needs a second click, then wipes the counts and refreshes the copy', async () => {
    const { t, calls } = transport();
    render(<SettingsView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear' }));
    // Armed: nothing has been sent yet.
    expect(calls.some((c) => c.op === 'retrieval.clear')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Clear? Click again to confirm' }));
    await waitFor(() =>
      expect(screen.getByTestId('retrieval-stats').textContent).toBe('0 this week')
    );
    expect(calls.filter((c) => c.op === 'retrieval.clear')).toHaveLength(1);
    expect(calls.some((c) => c.op === 'settings.set')).toBe(false);
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  it('an armed Clear disarms by itself after about four seconds', async () => {
    const { t, calls } = transport();
    render(<SettingsView transport={t} />);
    const button = await screen.findByRole('button', { name: 'Clear' });
    vi.useFakeTimers();
    try {
      fireEvent.click(button);
      expect(screen.getByRole('button', { name: 'Clear? Click again to confirm' })).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(CLEAR_CONFIRM_MS - 1);
      });
      expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      // That click only re-armed it: still nothing sent.
      expect(calls.some((c) => c.op === 'retrieval.clear')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so when counting is off, without hiding the counts', async () => {
    render(<SettingsView transport={transport(stats({ enabled: false })).t} />);
    await screen.findByRole('heading', { name: 'Search' });
    expect(screen.getByTestId('retrieval-stats').textContent).toContain('counting is off');
    expect(screen.getByTestId('retrieval-stats').textContent).toContain('3 this week');
  });
});
