// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useClickGuard } from './useClickGuard';

let report: (visible: boolean) => void = () => {};
function stubObserver() {
  vi.stubGlobal(
    'IntersectionObserverEntry',
    class {
      get isVisible() {
        return false;
      }
    }
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        report = (isVisible) => callback([{ isVisible }]);
      }
      observe() {}
      disconnect() {}
    }
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function setUp(active = true) {
  const button = document.createElement('button');
  document.body.append(button);
  const acted = vi.fn();
  const blocked = vi.fn();
  button.addEventListener('click', acted);
  renderHook(() => useClickGuard(active, { current: button }, blocked));
  const click = (detail: number) =>
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  return { acted, blocked, click };
}

describe('pointer clicks in the in-page palette', () => {
  it('act only while the palette is really visible', () => {
    stubObserver();
    const { acted, blocked, click } = setUp();
    click(1); // nothing reported yet
    report(false);
    click(1);
    expect(acted).not.toHaveBeenCalled();
    expect(blocked).toHaveBeenCalledTimes(2);
    report(true);
    click(1);
    expect(acted).toHaveBeenCalledTimes(1);
  });

  it('never hold back the keyboard', () => {
    stubObserver();
    const { acted, click } = setUp();
    report(false);
    click(0);
    expect(acted).toHaveBeenCalledTimes(1);
  });

  it('are left alone on other surfaces and where visibility cannot be asked', () => {
    stubObserver();
    const elsewhere = setUp(false);
    elsewhere.click(1);
    expect(elsewhere.acted).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    vi.stubGlobal('IntersectionObserverEntry', class {});
    const old = setUp();
    old.click(1);
    expect(old.acted).toHaveBeenCalledTimes(1);
  });
});
