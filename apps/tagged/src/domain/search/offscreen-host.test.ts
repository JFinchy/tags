import { describe, expect, it } from 'vitest';
import type { OffscreenReason } from '../../platform/chrome-api';
import type { OffscreenRequest } from './model';
import { createOffscreenHost } from './offscreen-host';

function setup() {
  const wanted = new Set<OffscreenReason>(['BATTERY_STATUS']);
  const log: string[] = [];
  const state = {
    downloading: false,
    hold: undefined as Promise<void> | undefined,
    during: undefined as ((op: string) => void) | undefined,
  };
  const host = createOffscreenHost(
    {
      ensure: async (r) => {
        log.push('ensure');
        wanted.add(r);
      },
      release: async (r) => {
        log.push('release');
        wanted.delete(r);
      },
      wanted: async () => [...wanted],
    },
    async (m: OffscreenRequest) => {
      if (m.target !== 'tagged-offscreen') return;
      log.push(m.op);
      await state.during?.(m.op);
      if (m.op === 'embed') await state.hold;
      return { ok: true, downloading: state.downloading, vectors: [[1]] };
    }
  );
  return { host, log, state, wanted };
}

describe('releasing the model', () => {
  it('does nothing, and creates nothing, when the model was never asked for', async () => {
    const e = setup();
    await e.host.release();
    expect(e.log).toEqual([]);
  });

  it('unloads the model even when the battery check keeps the document', async () => {
    const e = setup();
    await e.host.embed(['a']);
    e.log.length = 0;
    await e.host.release();
    expect(e.log).toEqual(['probe', 'unload', 'release']);
    expect([...e.wanted]).toEqual(['BATTERY_STATUS']);
  });

  it('leaves a download alone', async () => {
    const e = setup();
    await e.host.download();
    e.state.downloading = true;
    await e.host.release();
    expect(e.log).not.toContain('release');
    expect(e.log).not.toContain('unload');
  });

  it('leaves a running embed alone', async () => {
    const e = setup();
    let go = () => {};
    e.state.hold = new Promise<void>((done) => {
      go = done;
    });
    const run = e.host.embed(['a']);
    await e.host.release();
    expect(e.log).not.toContain('release');
    go();
    await run;
    await e.host.release();
    expect(e.log).toContain('release');
  });

  it.each([
    ['probe', ['unload', 'release']],
    ['unload', ['release']],
  ])('goes no further when an embed starts during the %s', async (step, never) => {
    const e = setup();
    await e.host.embed(['a']);
    e.log.length = 0;
    let go = () => {};
    let run: Promise<unknown> | undefined;
    e.state.during = (op) => {
      if (op !== step || run) return;
      e.state.hold = new Promise<void>((done) => {
        go = done;
      });
      run = e.host.embed(['b']);
    };
    await e.host.release();
    for (const later of never) expect(e.log).not.toContain(later);
    go();
    await run;
  });
});
