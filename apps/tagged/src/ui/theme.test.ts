// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { followSystemTheme } from './theme';

function fakeMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  return {
    matches,
    addEventListener: (_: string, fn: () => void) => void listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => void listeners.delete(fn),
    flip(next: boolean) {
      this.matches = next;
      for (const fn of listeners) fn();
    },
    count: () => listeners.size,
  };
}

describe('followSystemTheme', () => {
  it('picks the light theme when the system prefers light, follows changes, and stops', () => {
    const root = document.createElement('html');
    const media = fakeMedia(true);
    const stop = followSystemTheme(root, media as never);
    expect(root.dataset.theme).toBe('tagged-light');
    media.flip(false);
    expect(root.dataset.theme).toBe('tagged');
    stop();
    expect(media.count()).toBe(0);
  });

  it('stays on the dark theme otherwise', () => {
    const root = document.createElement('html');
    followSystemTheme(root, fakeMedia(false) as never);
    expect(root.dataset.theme).toBe('tagged');
  });
});
