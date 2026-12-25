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
   * `undefined` means the browser does not report occlusion; callers fail closed only when `false`.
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

export function rectShifted(
  expected: DialogRect,
  current: DialogRect,
  maxShiftPx = DEFAULT_MAX_SHIFT_PX
): boolean {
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
  if (state.unobstructed === false) return { allowed: false, reason: 'covered' };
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
