/**
 * Motion timings, curves, and interruptible FLIP controller matching
 * `docs/reset/mockups/2026-12-ui-v2.html` verbatim (`tags-ukhi`).
 */
export const MOTION_CURVES = {
  out: 'cubic-bezier(.22, 1, .36, 1)',
  spring: 'cubic-bezier(.34, 1.35, .64, 1)',
} as const;

export const MOTION_DURATIONS = {
  rowGlide: 300,
  rowEnter: 250,
  rowExit: 150,
  pillSlide: 250,
  tagFly: 300,
  tagSwing: 420,
  countPop: 420,
  menuOpen: 150,
  bulkEnter: 350,
} as const;

export interface MotionContext {
  typing?: boolean;
  arrowing?: boolean;
  reducedMotion?: boolean;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Never animate while typing, moving with arrow keys, or under reduced motion. */
export function shouldAnimate(ctx: MotionContext = {}): boolean {
  if (ctx.typing || ctx.arrowing) return false;
  return !(ctx.reducedMotion ?? prefersReducedMotion());
}

/**
 * Tracks in-flight Web Animations by logical key so pressing the same key rapidly cancels the
 * previous flight instead of piling animations, and closing mid-flight cancels everything cleanly.
 */
export class MotionController {
  private readonly active = new Map<string, Animation>();

  play(
    key: string,
    el: Element | null | undefined,
    keyframes: Keyframe[] | PropertyIndexedKeyframes,
    options: KeyframeAnimationOptions,
    ctx?: MotionContext
  ): Animation | null {
    this.active.get(key)?.cancel();
    this.active.delete(key);
    if (!shouldAnimate(ctx) || !el || typeof el.animate !== 'function') return null;
    const anim = el.animate(keyframes, { easing: MOTION_CURVES.out, ...options });
    this.active.set(key, anim);
    const cleanup = () => {
      if (this.active.get(key) === anim) this.active.delete(key);
    };
    anim.finished?.then(cleanup, cleanup);
    return anim;
  }

  get activeCount(): number {
    return this.active.size;
  }

  cancelAll(): void {
    for (const anim of this.active.values()) anim.cancel();
    this.active.clear();
  }
}

export interface RowRectSnapshot {
  bounds: DOMRectReadOnly;
  rects: Map<string, DOMRectReadOnly>;
}

/** Captures bounding rects for visible rows inside `container` only (keeps 500-row lists fast). */
export function captureRowRects(container: Element, selector = '.row[data-tab]'): RowRectSnapshot {
  const bounds = container.getBoundingClientRect();
  const rects = new Map<string, DOMRectReadOnly>();
  for (const el of container.querySelectorAll(selector)) {
    const id = el.getAttribute('data-tab');
    if (!id || rects.has(id)) continue;
    const b = el.getBoundingClientRect();
    if (b.bottom > bounds.top && b.top < bounds.bottom) {
      rects.set(id, b);
    }
  }
  return { bounds, rects };
}

/** FLIP-glides rows that moved within the visible viewport after an action (read pass then write pass). */
export function glideRows(
  controller: MotionController,
  container: Element,
  prev: RowRectSnapshot,
  ctx?: MotionContext,
  selector = '.row[data-tab]'
): number {
  if (!shouldAnimate(ctx)) return 0;
  const seen = new Set<string>();
  const pending: Array<
    | { kind: 'enter'; id: string; el: Element }
    | { kind: 'move'; id: string; el: Element; dx: number; dy: number }
  > = [];

  // Read pass: gather all layout metrics before triggering any writes/animations.
  for (const el of container.querySelectorAll(selector)) {
    const id = el.getAttribute('data-tab');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const b = el.getBoundingClientRect();
    if (b.top > prev.bounds.bottom + 40 || b.bottom < prev.bounds.top - 40) continue;
    const before = prev.rects.get(id);
    if (!before) {
      pending.push({ kind: 'enter', id, el });
      continue;
    }
    const dx = before.left - b.left;
    const dy = before.top - b.top;
    if (Math.abs(dx) + Math.abs(dy) > 1) {
      pending.push({ kind: 'move', id, el, dx, dy });
    }
  }

  // Write pass: start/cancel animations without interleaving layout reads.
  for (const job of pending) {
    if (job.kind === 'enter') {
      controller.play(
        `row:${job.id}`,
        job.el,
        [
          { opacity: 0, translate: '0 -4px' },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: MOTION_DURATIONS.rowEnter },
        ctx
      );
    } else {
      controller.play(
        `row:${job.id}`,
        job.el,
        [{ translate: `${job.dx}px ${job.dy}px` }, { translate: '0 0' }],
        { duration: MOTION_DURATIONS.rowGlide },
        ctx
      );
    }
  }
  return pending.length;
}

/** Slides the active nav/filter pill background from `prevRect` to `activeEl`. */
export function slidePill(
  controller: MotionController,
  key: string,
  activeEl: Element | null,
  prevRect: DOMRectReadOnly | undefined,
  ctx?: MotionContext
): Animation | null {
  if (!shouldAnimate(ctx) || !activeEl || !prevRect) return null;
  const next = activeEl.getBoundingClientRect();
  if (Math.abs(prevRect.top - next.top) >= 4) return null;
  return controller.play(
    `pill:${key}`,
    activeEl,
    [
      { translate: `${prevRect.left - next.left}px 0`, width: `${prevRect.width}px` },
      { translate: '0 0', width: `${next.width}px` },
    ],
    { duration: MOTION_DURATIONS.pillSlide, pseudoElement: '::before' },
    ctx
  );
}

/** Swings a newly landed tag chip around its punched hole. */
export function swingTag(
  controller: MotionController,
  tagKey: string,
  tagEl: Element | null,
  ctx?: MotionContext
): Animation | null {
  return controller.play(
    `tag:${tagKey}`,
    tagEl,
    [
      { rotate: '-11deg' },
      { rotate: '6deg', offset: 0.35 },
      { rotate: '-2.5deg', offset: 0.65 },
      { rotate: '0deg' },
    ],
    { duration: MOTION_DURATIONS.tagSwing, easing: 'ease-out' },
    ctx
  );
}
