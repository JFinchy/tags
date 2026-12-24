// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageMap, MessageOp } from '../background/messages';
import { PerformanceView } from './PerformanceView';
import type { PaletteTransport } from './runtime-client';

afterEach(cleanup);

const HOUR = 3_600_000;
const GB = 1024 ** 3;

const view = {
  now: 1_000_000,
  settings: {
    memory: { freeThreshold: 0.15, action: 'flag', tabBudget: 25 },
    lowPower: { mode: 'auto', cpuThreshold: 0.7, battery: 0.2, suspendIdleMin: 15 },
  },
  settingsOk: true,
  memory: { capacity: 16 * GB, availableCapacity: 2 * GB, free: 0.125, pressure: true },
  cpu: { load: 0.42, at: 1_000_000 },
  battery: {
    watching: true,
    reading: { supported: true, level: 0.55, charging: false },
  },
  lowPower: {
    state: { on: true, since: 900_000, reasons: ['cpu'], manual: false },
    transitions: [{ at: 900_000, on: true, reasons: ['cpu'] }],
    shelfScaled: true,
  },
  overBudget: [{ windowId: 1, loaded: 31, budget: 25, excess: 6, label: 'Window 2' }],
  flagged: [
    {
      tabId: 1,
      windowId: 1,
      title: 'Old tab',
      url: 'https://a.com/',
      idleMs: 48 * HOUR,
      reasons: ['budget'],
      tagged: false,
    },
  ],
  duplicates: 2,
  kept: { 'call-site': 2, changed: 1 },
  memoryStalled: true,
  idleOverDay: [
    { tabId: 3, windowId: 1, title: 'Forgotten doc', url: 'https://b.com/', idleMs: 50 * HOUR },
  ],
  audio: [{ tabId: 4, windowId: 1, title: 'lofi beats', url: 'https://c.com/', idleMs: 0 }],
};

function transport() {
  const calls: Array<{ op: string; args: unknown }> = [];
  const t: PaletteTransport = {
    async send<K extends MessageOp>(op: K, args: MessageMap[K]['args']) {
      calls.push({ op, args });
      if (op === 'performance.get') return { view } as MessageMap[K]['result'];
      if (op === 'performance.flagged')
        return {
          summary: 'Suspended 1 tab',
          suspended: 1,
          shelved: 0,
          dismissed: 0,
        } as MessageMap[K]['result'];
      if (op === 'performance.lowPower')
        return { summary: 'Low power on', state: view.lowPower.state } as MessageMap[K]['result'];
      throw new Error(`unexpected ${op}`);
    },
  };
  return { t, calls };
}

describe('PerformanceView', () => {
  it('renders the machine readings, low power state, flagged rows and the advice block', async () => {
    const { t } = transport();
    render(<PerformanceView transport={t} />);
    expect(await screen.findByTestId('performance-view')).toBeTruthy();
    expect(screen.getByTestId('perf-memory').textContent).toMatch(
      /13% free of 16\.0 GB.*15%.*low now/
    );
    expect(screen.getByTestId('perf-cpu').textContent).toBe('CPU: 42% busy');
    expect(screen.getByTestId('perf-battery').textContent).toBe('Battery: 55%, unplugged');
    expect(screen.getByTestId('perf-duplicates').textContent).toBe('Duplicate tabs: 2');
    expect(screen.getByTestId('perf-over-budget').textContent).toMatch(
      /Window 2: 31 loaded tabs \(limit 25\)/
    );
    expect(screen.getByTestId('perf-lp-state').textContent).toMatch(/^On \(cpu\)/);
    expect(screen.getByTestId('perf-lp-state').textContent).toMatch(/Shelf runs 4 times sooner/);
    expect(screen.getByTestId('perf-flagged-list').textContent).toMatch(/Old tab/);
    expect(screen.getByRole('button', { name: 'Suspend these' })).toBeTruthy();
    expect(screen.getByTestId('perf-advice').textContent).toMatch(/Shift\+Esc/);
    expect(screen.getByTestId('perf-advice').textContent).toMatch(
      /chrome:\/\/settings\/performance/
    );
    expect(screen.getByTestId('perf-advice').textContent).toMatch(/uBlock Origin Lite/);
  });

  it('says why tabs are left loaded, and that memory suspending has stopped', async () => {
    const { t } = transport();
    render(<PerformanceView transport={t} />);
    expect((await screen.findByTestId('perf-kept')).textContent).toBe(
      'Not suspended or closed for memory: 2 on meeting sites, 1 changed lately.'
    );
    expect(screen.getByTestId('perf-stalled').textContent).toMatch(/starts again/);
  });

  it('lists the idle and audio tabs under their counts, not just the counts', async () => {
    const { t } = transport();
    render(<PerformanceView transport={t} />);
    await screen.findByTestId('perf-idle');
    expect(screen.getByTestId('perf-idle').textContent).toBe('Tabs not used for a day or more: 1');
    expect(screen.getByTestId('perf-idle-rows').textContent).toMatch(/Forgotten doc · idle 2 days/);
    expect(screen.getByTestId('perf-audio').textContent).toBe('Background tabs playing sound: 1');
    expect(screen.getByTestId('perf-audio-rows').textContent).toMatch(/lofi beats/);
  });

  it('Suspend these runs the flagged action and shows its summary', async () => {
    const { t, calls } = transport();
    render(<PerformanceView transport={t} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend these' }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.op === 'performance.flagged' && (c.args as { action: string }).action === 'suspend'
        )
      ).toBe(true)
    );
    expect(await screen.findByText('Suspended 1 tab')).toBeTruthy();
  });

  it('shows an alert when the view cannot be read', async () => {
    const t: PaletteTransport = {
      async send() {
        throw new Error('down');
      },
    };
    render(<PerformanceView transport={t} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
