// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFocusGuard } from './useFocusGuard';

let focused = true;
beforeEach(() => {
  focused = true;
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const blur = () => {
  window.dispatchEvent(new Event('blur'));
  vi.advanceTimersByTime(1);
};

describe('the in-page palette and the keyboard', () => {
  it('reports a loss straight after opening as early, once', () => {
    const lost = vi.fn();
    renderHook(() => useFocusGuard(true, lost));
    focused = false;
    blur();
    blur();
    expect(lost.mock.calls).toEqual([[true]]);
  });

  it('reports a later loss as not early', () => {
    const lost = vi.fn();
    renderHook(() => useFocusGuard(true, lost));
    vi.advanceTimersByTime(5_000);
    focused = false;
    blur();
    expect(lost.mock.calls).toEqual([[false]]);
  });

  it('ignores a blur that keeps the focus here (its own menus and fields)', () => {
    const lost = vi.fn();
    renderHook(() => useFocusGuard(true, lost));
    blur();
    vi.advanceTimersByTime(5_000);
    expect(lost).not.toHaveBeenCalled();
  });

  it('notices a frame that never got the keyboard', () => {
    focused = false;
    const lost = vi.fn();
    renderHook(() => useFocusGuard(true, lost));
    vi.advanceTimersByTime(700);
    expect(lost.mock.calls).toEqual([[true]]);
  });

  it('does nothing on the other surfaces', () => {
    focused = false;
    const lost = vi.fn();
    renderHook(() => useFocusGuard(false, lost));
    blur();
    vi.advanceTimersByTime(5_000);
    expect(lost).not.toHaveBeenCalled();
  });
});
