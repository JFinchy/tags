import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import {
  appendSample,
  CPU_KEEP_MAX,
  CPU_SAMPLES_KEY,
  type CpuRaw,
  lastReading,
  latestAbove,
  loadBetween,
  parseSamples,
  rawSample,
  readings,
  sampleCpu,
  sustainedAbove,
} from './cpu';

const S = 1000;
const raw = (at: number, total: number, idle: number, processors = 4): CpuRaw => ({
  at,
  total,
  idle,
  processors,
});

describe('loadBetween', () => {
  it.each([
    ['half busy', raw(0, 0, 0), raw(S, 1000, 500), 0.5],
    ['fully busy', raw(0, 100, 50), raw(S, 200, 50), 1],
    ['fully idle', raw(0, 100, 50), raw(S, 200, 150), 0],
    ['a quarter busy', raw(0, 0, 0), raw(S, 400, 300), 0.25],
  ])('%s', (_name, a, b, expected) => {
    expect(loadBetween(a, b)).toBeCloseTo(expected, 10);
  });

  it.each([
    ['zero delta (nothing elapsed)', raw(0, 100, 50), raw(S, 100, 50)],
    ['total went backwards (a counter reset after a resume)', raw(0, 900, 500), raw(S, 100, 50)],
    ['idle went backwards', raw(0, 100, 50), raw(S, 200, 40)],
    ['idle grew more than total', raw(0, 100, 50), raw(S, 110, 80)],
    ['time did not move forward', raw(S, 100, 50), raw(S, 200, 100)],
    ['time went backwards', raw(S, 100, 50), raw(0, 200, 100)],
    ['the processor count changed', raw(0, 100, 50, 4), raw(S, 200, 100, 8)],
    ['no processors', raw(0, 0, 0, 0), raw(S, 0, 0, 0)],
    ['not a number', raw(0, 100, 50), raw(S, Number.NaN, 100)],
  ])('no reading for %s', (_name, a, b) => {
    expect(loadBetween(a, b)).toBeUndefined();
  });

  it('a single-processor machine works the same as many', () => {
    const one = rawSample(0, [{ usage: { user: 0, kernel: 0, idle: 0, total: 0 } }]);
    const two = rawSample(S, [{ usage: { user: 300, kernel: 100, idle: 600, total: 1000 } }]);
    expect(one.processors).toBe(1);
    expect(loadBetween(one, two)).toBeCloseTo(0.4, 10);
  });

  it('sums processors: one pegged and three idle is 25%', () => {
    const t0 = rawSample(
      0,
      Array.from({ length: 4 }, () => ({ usage: z() }))
    );
    const t1 = rawSample(S, [
      { usage: { user: 1000, kernel: 0, idle: 0, total: 1000 } },
      ...Array.from({ length: 3 }, () => ({
        usage: { user: 0, kernel: 0, idle: 1000, total: 1000 },
      })),
    ]);
    expect(loadBetween(t0, t1)).toBeCloseTo(0.25, 10);
  });

  it('property: a load is always within 0..1', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1e9 }),
        fc.integer({ min: 0, max: 1e9 }),
        fc.integer({ min: 1, max: 1e9 }),
        fc.integer({ min: 0, max: 1e9 }),
        (idle0, extra, dTotal, dIdleRaw) => {
          const dIdle = dIdleRaw % (dTotal + 1);
          const a = raw(0, idle0 + extra, idle0);
          const b = raw(1, idle0 + extra + dTotal, idle0 + dIdle);
          const load = loadBetween(a, b);
          expect(load).toBeDefined();
          expect(load as number).toBeGreaterThanOrEqual(0);
          expect(load as number).toBeLessThanOrEqual(1);
        }
      )
    );
  });
});

function z() {
  return { user: 0, kernel: 0, idle: 0, total: 0 };
}

/** Samples every `step` ms from 0, each interval `busy` busy of 1000 ticks. */
function steady(count: number, step: number, busy: number): CpuRaw[] {
  return Array.from({ length: count }, (_v, i) => raw(i * step, i * 1000, i * (1000 - busy)));
}

describe('readings', () => {
  it('skips the unusable pair and keeps the rest', () => {
    const samples = [raw(0, 0, 0), raw(S, 1000, 500), raw(2 * S, 100, 50), raw(3 * S, 1100, 550)];
    expect(readings(samples).map((r) => [r.from, r.at, r.load])).toEqual([
      [0, S, 0.5],
      [2 * S, 3 * S, 0.5],
    ]);
    expect(lastReading(samples)?.at).toBe(3 * S);
    expect(lastReading([])).toBeUndefined();
    expect(lastReading([raw(0, 0, 0)])).toBeUndefined();
  });
});

describe('sustainedAbove (70% for 2 minutes)', () => {
  const T = 0.7;
  it('is true after 2 minutes of 30 s readings all above the threshold', () => {
    const samples = steady(5, 30 * S, 900); // 0, 30, 60, 90, 120 s: four 90% readings
    expect(sustainedAbove(samples, T, 120 * S)).toBe(true);
  });

  it('is false one reading short of 2 minutes', () => {
    expect(sustainedAbove(steady(4, 30 * S, 900), T, 90 * S)).toBe(false);
  });

  it('is false when one reading in the window dips to the threshold or below', () => {
    const samples = steady(5, 30 * S, 900);
    // Make the middle reading 50% busy.
    samples[2] = raw(60 * S, 2 * 1000 - 500 + 500 - 0, 2 * 100 + 500);
    expect(readings(samples).map((r) => r.load > T)).toContain(false);
    expect(sustainedAbove(samples, T, 120 * S)).toBe(false);
  });

  it('exactly at the threshold is not above it', () => {
    expect(sustainedAbove(steady(6, 30 * S, 700), T, 150 * S)).toBe(false);
    expect(sustainedAbove(steady(6, 30 * S, 701), T, 150 * S)).toBe(true);
  });

  it('is false when the newest reading is stale (a long sleep since)', () => {
    const samples = steady(5, 30 * S, 900);
    expect(sustainedAbove(samples, T, 120 * S + 10 * 60_000)).toBe(false);
  });

  it('a counter reset inside the run breaks it (the discarded pair leaves a gap)', () => {
    const samples = [
      raw(0, 0, 0),
      raw(30 * S, 1000, 100),
      raw(60 * S, 2000, 200),
      raw(90 * S, 100, 10), // reset: total went backwards
      raw(120 * S, 1100, 110),
      raw(150 * S, 2100, 210),
    ];
    // Only 60 s of unbroken readings after the reset.
    expect(sustainedAbove(samples, T, 150 * S)).toBe(false);
    // Another minute of load after the reset makes it sustained again.
    const more = [...samples, raw(180 * S, 3100, 310), raw(210 * S, 4100, 410)];
    expect(sustainedAbove(more, T, 210 * S)).toBe(true);
  });

  it('a coarse (5 minute) reading cannot prove a sustained run on its own', () => {
    const samples = [raw(0, 0, 0), raw(5 * 60_000, 5000, 500)];
    expect(lastReading(samples)?.load).toBeCloseTo(0.9, 10);
    expect(latestAbove(samples, T)).toBe(true); // enough to start sampling every 30 s
    expect(sustainedAbove(samples, T, 5 * 60_000)).toBe(false);
  });

  it('a coarse reading does not extend a short fine run backwards', () => {
    const samples = [
      raw(0, 0, 0),
      raw(5 * 60_000, 5000, 500), // coarse, high
      raw(5 * 60_000 + 30 * S, 6000, 600),
      raw(5 * 60_000 + 60 * S, 7000, 700),
    ];
    expect(sustainedAbove(samples, T, 6 * 60_000)).toBe(false);
  });

  it('too few samples is simply false', () => {
    expect(sustainedAbove([], T, 0)).toBe(false);
    expect(sustainedAbove([raw(0, 0, 0)], T, 0)).toBe(false);
  });

  it('the 85% threshold needs the higher load', () => {
    const samples = steady(5, 30 * S, 800);
    expect(sustainedAbove(samples, 0.7, 120 * S)).toBe(true);
    expect(sustainedAbove(samples, 0.85, 120 * S)).toBe(false);
  });
});

describe('storage of samples', () => {
  it('appends, keeps time strictly increasing and bounds the list', () => {
    let samples: CpuRaw[] = [];
    for (let i = 0; i < CPU_KEEP_MAX + 20; i += 1)
      samples = appendSample(samples, raw(i * 10 * S, i, 0));
    expect(samples.length).toBeLessThanOrEqual(CPU_KEEP_MAX);
    const again = appendSample(samples, raw(samples.at(-1)?.at ?? 0, 1, 0));
    expect(again.filter((s) => s.at === samples.at(-1)?.at)).toHaveLength(1);
  });

  it('drops samples older than 15 minutes', () => {
    const out = appendSample([raw(0, 0, 0)], raw(20 * 60_000, 1, 0));
    expect(out.map((s) => s.at)).toEqual([20 * 60_000]);
  });

  it('parseSamples drops malformed rows and sorts', () => {
    expect(
      parseSamples([raw(2, 1, 1), { at: 'x' }, null, 5, raw(1, 1, 1), { at: 3, total: 1 }])
    ).toEqual([raw(1, 1, 1), raw(2, 1, 1)]);
    expect(parseSamples('nope')).toEqual([]);
  });

  it('sampleCpu reads the fake chrome, stores in session and yields a load on the second sample', async () => {
    const api = createFakeChromeApi();
    const first = await sampleCpu(api, 0, 0);
    expect(first).toHaveLength(1);
    api.fake.advanceCpu(900, 100);
    const second = await sampleCpu(api, 30 * S);
    expect(second).toHaveLength(2);
    expect(lastReading(second)?.load).toBeCloseTo(0.9, 10);
    expect((await api.storage.session.get(CPU_SAMPLES_KEY))[CPU_SAMPLES_KEY]).toHaveLength(2);
  });

  it('sampleCpu survives system.cpu failing: the old samples stay', async () => {
    const api = createFakeChromeApi();
    await sampleCpu(api, 0);
    api.fake.failNext('system.cpu.getInfo', 'unavailable');
    expect(await sampleCpu(api, 60 * S)).toHaveLength(1);
  });

  it('sampleCpu ignores a second ask within 20 seconds (a 1 s load is noise)', async () => {
    const api = createFakeChromeApi();
    await sampleCpu(api, 0);
    api.fake.advanceCpu(900, 100);
    expect(await sampleCpu(api, 5 * S)).toHaveLength(1);
    expect(await sampleCpu(api, 20 * S)).toHaveLength(2);
  });
});
