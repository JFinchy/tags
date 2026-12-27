// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureRowRects,
  glideRows,
  MOTION_CURVES,
  MOTION_DURATIONS,
  MotionController,
  shouldAnimate,
} from './motion';

const PROTOTYPE_PATH = join(
  import.meta.dirname,
  '../../../../../docs/reset/mockups/2026-12-ui-v2.html'
);

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubAnimate(el: Element) {
  const anims: Array<{ cancel: ReturnType<typeof vi.fn>; finished: Promise<void> }> = [];
  el.animate = vi.fn(() => {
    const a = { cancel: vi.fn(), finished: new Promise<void>(() => undefined) };
    anims.push(a);
    return a as unknown as Animation;
  });
  return anims;
}

describe('motion curves, durations, and controller (tags-ukhi)', () => {
  it('matches the prototype curves and durations verbatim', () => {
    const html = readFileSync(PROTOTYPE_PATH, 'utf8');
    expect(html).toContain(`OUT = '${MOTION_CURVES.out}'`);
    expect(html).toContain(`SPRING = '${MOTION_CURVES.spring}'`);
    expect(html).toContain(`duration: ${MOTION_DURATIONS.rowGlide}`);
    expect(html).toContain(`duration: ${MOTION_DURATIONS.rowEnter}`);
    expect(html).toContain(`duration: ${MOTION_DURATIONS.rowExit}`);
    expect(html).toContain(`duration: ${MOTION_DURATIONS.pillSlide}`);
    expect(html).toContain(`duration: ${MOTION_DURATIONS.tagSwing}`);
    expect(html).toContain(`duration: ${MOTION_DURATIONS.countPop}`);
  });

  it('never animates while typing, using arrow keys, or under reduced motion', () => {
    expect(shouldAnimate({ reducedMotion: false })).toBe(true);
    expect(shouldAnimate({ typing: true, reducedMotion: false })).toBe(false);
    expect(shouldAnimate({ arrowing: true, reducedMotion: false })).toBe(false);
    expect(shouldAnimate({ reducedMotion: true })).toBe(false);
  });

  it('cancels prior animations when the same key fires 10 times fast and on close mid-flight', () => {
    const el = document.createElement('div');
    const anims = stubAnimate(el);
    const controller = new MotionController();

    for (let i = 0; i < 10; i += 1) {
      controller.play(
        'tag:work',
        el,
        [{ rotate: '0deg' }, { rotate: '5deg' }],
        { duration: 300 },
        {
          reducedMotion: false,
        }
      );
    }
    expect(controller.activeCount).toBe(1);
    for (let i = 0; i < 9; i += 1) {
      expect(anims[i]?.cancel).toHaveBeenCalledTimes(1);
    }
    expect(anims[9]?.cancel).not.toHaveBeenCalled();

    // Closing mid-flight cancels remaining active animation.
    controller.cancelAll();
    expect(anims[9]?.cancel).toHaveBeenCalledTimes(1);
    expect(controller.activeCount).toBe(0);
  });

  it('glides only visible rows in a 500-row list within a single frame budget (<16ms)', () => {
    const container = document.createElement('div');
    container.getBoundingClientRect = () =>
      ({ top: 0, bottom: 360, left: 0, right: 700, width: 700, height: 360 }) as DOMRect;
    const rows: HTMLDivElement[] = [];
    for (let i = 0; i < 500; i += 1) {
      const row = document.createElement('div');
      row.className = 'row';
      row.dataset.tab = String(i);
      const y = i * 36;
      row.getBoundingClientRect = () =>
        ({ top: y, bottom: y + 36, left: 0, right: 700, width: 700, height: 36 }) as DOMRect;
      stubAnimate(row);
      container.appendChild(row);
      rows.push(row);
    }

    const prev = captureRowRects(container);
    // Move visible rows down by 36px.
    for (let i = 0; i < 500; i += 1) {
      const y = i * 36 + 36;
      rows[i]!.getBoundingClientRect = () =>
        ({ top: y, bottom: y + 36, left: 0, right: 700, width: 700, height: 36 }) as DOMRect;
    }
    const controller = new MotionController();
    const start = performance.now();
    const animated = glideRows(controller, container, prev, { reducedMotion: false });
    const elapsed = performance.now() - start;

    expect(animated).toBeLessThan(20);
    expect(elapsed).toBeLessThan(16);
    controller.cancelAll();
  });
});
