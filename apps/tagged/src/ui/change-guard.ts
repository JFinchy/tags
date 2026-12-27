import { accessOf } from '../background/access';
import type { PaletteTransport } from './runtime-client';

/**
 * Client-side guard for changes initiated inside the in-page dialog (`popover.html`).
 *
 * A website can obscure the dialog with an overlay, move it off-screen or shift it right before a
 * click, or send a message while the dialog is hidden or unfocused. Before sending a state-changing
 * message from the dialog, callers ask `canChangeFromDialog(state)`.
 */
export type ChangeGuardReason = 'hidden' | 'unfocused' | 'covered' | 'moved';

export type ChangeGuardResult = { allowed: true } | { allowed: false; reason: ChangeGuardReason };

export interface DialogRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DialogGuardState {
  /** `document.visibilityState === 'visible'` */
  visible: boolean;
  /** `document.hasFocus()` */
  focused: boolean;
  /**
   * Whether the dialog is painted unobstructed (e.g. from IntersectionObserver v2 `isVisible`).
   * Fails closed unless strictly `true`.
   */
  unobstructed?: boolean;
  /** Current bounding rect of the dialog root, when known. */
  currentRect?: DialogRect;
  /** Previous bounding rect captured at pointerdown/focus, when known. */
  expectedRect?: DialogRect;
  /** Maximum movement (px) tolerated between `expectedRect` and `currentRect`. Default 1. */
  maxShiftPx?: number;
}

const DEFAULT_MAX_SHIFT_PX = 1;
const INITIAL_IOV2_WAIT_MS = 150;

function isFiniteRect(r: DialogRect): boolean {
  return (
    Number.isFinite(r.left) &&
    Number.isFinite(r.top) &&
    Number.isFinite(r.width) &&
    Number.isFinite(r.height)
  );
}

export function rectShifted(
  expected: DialogRect,
  current: DialogRect,
  maxShiftPx = DEFAULT_MAX_SHIFT_PX
): boolean {
  if (!Number.isFinite(maxShiftPx) || maxShiftPx < 0) return true;
  if (!isFiniteRect(expected) || !isFiniteRect(current)) return true;
  return (
    Math.abs(current.left - expected.left) > maxShiftPx ||
    Math.abs(current.top - expected.top) > maxShiftPx ||
    Math.abs(current.width - expected.width) > maxShiftPx ||
    Math.abs(current.height - expected.height) > maxShiftPx
  );
}

/** Pure decision: returns whether a dialog change may proceed right now. */
export function canChangeFromDialog(state: DialogGuardState): ChangeGuardResult {
  if (!state.visible) return { allowed: false, reason: 'hidden' };
  if (!state.focused) return { allowed: false, reason: 'unfocused' };
  if (state.unobstructed !== true) return { allowed: false, reason: 'covered' };
  if (
    state.currentRect &&
    (!isFiniteRect(state.currentRect) ||
      state.currentRect.width <= 0 ||
      state.currentRect.height <= 0)
  ) {
    return { allowed: false, reason: 'covered' };
  }
  if (
    state.expectedRect &&
    state.currentRect &&
    rectShifted(state.expectedRect, state.currentRect, state.maxShiftPx)
  ) {
    return { allowed: false, reason: 'moved' };
  }
  return { allowed: true };
}

/** Reads the live DOM snapshot for `target` in the browser. */
export function readDialogGuardState(
  target: Element | null,
  options: { unobstructed?: boolean; expectedRect?: DialogRect; maxShiftPx?: number } = {}
): DialogGuardState {
  const rect = target?.getBoundingClientRect();
  return {
    visible: document.visibilityState === 'visible',
    focused: document.hasFocus(),
    ...(options.unobstructed === undefined ? {} : { unobstructed: options.unobstructed }),
    ...(rect
      ? { currentRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }
      : {}),
    ...(options.expectedRect ? { expectedRect: options.expectedRect } : {}),
    ...(options.maxShiftPx === undefined ? {} : { maxShiftPx: options.maxShiftPx }),
  };
}

function toDialogRect(r: DOMRectReadOnly): DialogRect {
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function supportsIntersectionV2(): boolean {
  return (
    typeof IntersectionObserver === 'function' &&
    typeof IntersectionObserverEntry === 'function' &&
    'isVisible' in IntersectionObserverEntry.prototype
  );
}

/**
 * Wraps a popover transport so every state-changing RPC (`accessOf(op)?.changes === true`) is
 * blocked unless the dialog is visible, focused, unobstructed, and unmoved. Read-only ops and
 * `popover.close` pass through untouched.
 */
export function createDialogGuardTransport(
  inner: PaletteTransport,
  getTarget: () => Element | null
): { transport: PaletteTransport; dispose(): void } {
  const hasIOv2 = supportsIntersectionV2();
  let unobstructed = !hasIOv2;
  let hasObservation = !hasIOv2;
  let lastIntersectionRect: DialogRect | undefined;
  let expectedIntersectionRect: DialogRect | undefined;
  let expectedLocalRect: DialogRect | undefined;
  let waiters: Array<() => void> = [];

  const flushWaiters = () => {
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve();
  };

  let observer: IntersectionObserver | undefined;
  let observedEl: Element | null = null;
  const pickTarget = (): Element | null =>
    document.querySelector('.tagged-palette, [role="dialog"]') ?? getTarget();
  const ensureObserver = () => {
    if (!hasIOv2) return;
    const next = pickTarget();
    if (!next || next === observedEl) return;
    observer?.disconnect();
    observedEl = next;
    hasObservation = false;
    unobstructed = false;
    observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        const v2 = entry as IntersectionObserverEntry & { isVisible?: boolean };
        hasObservation = true;
        const rect = entry.boundingClientRect;
        unobstructed =
          v2.isVisible === true &&
          entry.intersectionRatio > 0 &&
          Number.isFinite(rect.width) &&
          Number.isFinite(rect.height) &&
          rect.width > 0 &&
          rect.height > 0;
        lastIntersectionRect = toDialogRect(entry.intersectionRect);
        flushWaiters();
      },
      { threshold: 0, trackVisibility: true, delay: 100 } as IntersectionObserverInit
    );
    observer.observe(next);
  };
  ensureObserver();

  const captureExpected = () => {
    ensureObserver();
    const target = pickTarget();
    const rect = target?.getBoundingClientRect();
    if (rect) expectedLocalRect = toDialogRect(rect);
    if (lastIntersectionRect) expectedIntersectionRect = lastIntersectionRect;
  };
  const resetVisibility = () => {
    if (hasIOv2) {
      unobstructed = false;
      hasObservation = false;
      observer?.disconnect();
      observer = undefined;
      observedEl = null;
    }
    expectedLocalRect = undefined;
    expectedIntersectionRect = undefined;
  };
  const onVisibilityChange = () => {
    if (document.visibilityState !== 'visible') resetVisibility();
  };

  document.addEventListener('pointerdown', captureExpected, true);
  document.addEventListener('keydown', captureExpected, true);
  window.addEventListener('blur', resetVisibility);
  window.addEventListener('pagehide', resetVisibility);
  document.addEventListener('visibilitychange', onVisibilityChange);

  const waitForInitialObservation = async () => {
    if (hasObservation) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, INITIAL_IOV2_WAIT_MS);
      waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  const isDialogReadOnlyCommand = (op: string, args: unknown): boolean => {
    if (op !== 'commands.run' || typeof args !== 'object' || args === null) return false;
    const id = (args as { id?: unknown }).id;
    return id === 'copy-url' || id === 'copy-markdown';
  };

  const transport: PaletteTransport = {
    async send(op, args) {
      if (accessOf(op)?.changes !== true || isDialogReadOnlyCommand(op, args)) {
        return inner.send(op, args);
      }
      ensureObserver();
      if (!hasObservation && document.visibilityState === 'visible' && document.hasFocus()) {
        await waitForInitialObservation();
      }
      const localState = readDialogGuardState(pickTarget(), {
        unobstructed,
        expectedRect: expectedLocalRect,
      });
      const localCheck = canChangeFromDialog(localState);
      if (!localCheck.allowed) {
        throw new Error(`Dialog change blocked: ${localCheck.reason}`);
      }
      if (expectedIntersectionRect && lastIntersectionRect) {
        const hostCheck = canChangeFromDialog({
          ...localState,
          expectedRect: expectedIntersectionRect,
          currentRect: lastIntersectionRect,
        });
        if (!hostCheck.allowed) {
          throw new Error(`Dialog change blocked: ${hostCheck.reason}`);
        }
      }
      return inner.send(op, args);
    },
  };

  return {
    transport,
    dispose() {
      observer?.disconnect();
      document.removeEventListener('pointerdown', captureExpected, true);
      document.removeEventListener('keydown', captureExpected, true);
      window.removeEventListener('blur', resetVisibility);
      window.removeEventListener('pagehide', resetVisibility);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushWaiters();
    },
  };
}
