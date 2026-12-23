// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALM_OFF_MESSAGE, LIGHTEN_ATTR, LIGHTEN_CSS, lightenPage } from './inject';

type Listener = (message: unknown, sender: unknown, reply: (r: unknown) => void) => void;
const listeners = new Set<Listener>();
const runtime: { id?: string; onMessage: unknown } = {
  id: 'tagged',
  onMessage: {
    addListener: (l: Listener) => listeners.add(l),
    removeListener: (l: Listener) => listeners.delete(l),
  },
};

interface Props {
  muted?: boolean;
  loop?: boolean;
  autoplay?: boolean;
  paused?: boolean;
  srcObject?: unknown;
}

/** happy-dom plays nothing: the element gets just the state the function reads. */
function media(tag: 'video' | 'audio', props: Props = {}) {
  const el = document.createElement(tag) as HTMLVideoElement;
  const state = { muted: true, loop: true, autoplay: false, paused: false, ...props };
  for (const key of ['muted', 'loop', 'autoplay', 'paused', 'srcObject'] as const) {
    Object.defineProperty(el, key, { get: () => state[key] ?? null, configurable: true });
  }
  el.pause = vi.fn(() => {
    state.paused = true;
  });
  el.play = vi.fn(async () => {
    state.paused = false;
  });
  document.body.append(el);
  return { el, state };
}

let hidden = true;
const lit = () => document.documentElement.hasAttribute(LIGHTEN_ATTR);

beforeEach(() => {
  vi.useFakeTimers();
  hidden = true;
  runtime.id = 'tagged';
  vi.stubGlobal('chrome', { runtime });
  Object.defineProperty(document, 'visibilityState', {
    get: () => (hidden ? 'hidden' : 'visible'),
    configurable: true,
  });
});
afterEach(() => {
  lightenPage('off');
  document.body.innerHTML = '';
  listeners.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the stylesheet', () => {
  it('shortens rather than stops, so end states and end events still happen', () => {
    expect(LIGHTEN_CSS).not.toMatch(/play-state|animation:\s*none|transition:\s*none/);
    for (const part of [
      `:root[${LIGHTEN_ATTR}]`,
      'animation-duration:.001ms!important',
      'animation-delay:0s!important',
      'animation-iteration-count:1!important',
      'transition-duration:.001ms!important',
      'transition-delay:0s!important',
    ]) {
      expect(LIGHTEN_CSS).toContain(part);
    }
  });
});

describe('media', () => {
  it('pauses decorative video and resumes it', () => {
    const loop = media('video');
    const auto = media('video', { loop: false, autoplay: true });
    lightenPage('media');
    expect([loop.state.paused, auto.state.paused]).toEqual([true, true]);
    lightenPage('off');
    expect([loop.state.paused, auto.state.paused]).toEqual([false, false]);
  });

  it.each([
    ['audio', 'audio', {}],
    ['unmuted', 'video', { muted: false }],
    ['neither looping nor autoplaying', 'video', { loop: false }],
    ['live', 'video', { srcObject: {} }],
  ] as const)('never pauses %s', (_name, tag, props) => {
    const m = media(tag, props);
    lightenPage('media');
    expect(m.el.pause).not.toHaveBeenCalled();
  });

  it('never pauses audio that starts later either', () => {
    lightenPage('media');
    const m = media('audio');
    m.el.dispatchEvent(new Event('play'));
    expect(m.el.pause).not.toHaveBeenCalled();
  });

  it('pauses nothing on a page with a live stream (a call)', () => {
    const decor = media('video');
    media('audio', { srcObject: {}, muted: false });
    lightenPage('media');
    expect(decor.el.pause).not.toHaveBeenCalled();
  });

  it('never pauses the picture-in-picture video', () => {
    const m = media('video');
    Object.defineProperty(document, 'pictureInPictureElement', {
      get: () => m.el,
      configurable: true,
    });
    lightenPage('media');
    expect(m.el.pause).not.toHaveBeenCalled();
    Object.defineProperty(document, 'pictureInPictureElement', { get: () => null });
  });

  it('pauses nothing while the page is visible, or in css mode', () => {
    const m = media('video');
    lightenPage('css');
    hidden = false;
    lightenPage('media');
    expect(m.el.pause).not.toHaveBeenCalled();
  });

  it('pauses one that starts later while hidden', () => {
    lightenPage('media');
    const m = media('video');
    m.el.dispatchEvent(new Event('play'));
    expect(m.state.paused).toBe(true);
  });

  it('resumes when the tab is looked at again (css mode), keeping the page light', () => {
    const m = media('video');
    lightenPage('media');
    lightenPage('css');
    expect(m.state.paused).toBe(false);
    expect(lit()).toBe(true);
  });

  it.each([
    [
      'unmuted',
      (m: ReturnType<typeof media>) => {
        m.state.muted = false;
      },
    ],
    [
      'sought elsewhere',
      (m: ReturnType<typeof media>) => {
        m.el.currentTime = 7;
      },
    ],
    [
      'given another source',
      (m: ReturnType<typeof media>) =>
        Object.defineProperty(m.el, 'currentSrc', { get: () => 'b' }),
    ],
    ['removed', (m: ReturnType<typeof media>) => m.el.remove()],
    [
      'played by the person, then stopped',
      (m: ReturnType<typeof media>) => {
        hidden = false;
        m.el.dispatchEvent(new Event('play'));
      },
    ],
  ])('does not resume one %s since', (_name, change) => {
    const m = media('video');
    lightenPage('media');
    change(m);
    lightenPage('off');
    expect(m.el.play).not.toHaveBeenCalled();
  });
});

describe('undoing itself', () => {
  it('on a message from Tagged, which is how it is reached after access is revoked', () => {
    const m = media('video');
    lightenPage('media');
    const reply = vi.fn();
    for (const l of [...listeners]) l({ type: 'something else' }, {}, reply);
    expect(lit()).toBe(true);
    for (const l of [...listeners]) l({ type: CALM_OFF_MESSAGE }, {}, reply);
    expect(reply).toHaveBeenCalledWith(true);
    expect(lit()).toBe(false);
    expect(m.state.paused).toBe(false);
    expect(listeners.size).toBe(0);
  });

  it('when Tagged can no longer be reached (removed, disabled, reloaded)', () => {
    const m = media('video');
    lightenPage('media');
    vi.advanceTimersByTime(60_000);
    expect(lit()).toBe(true);
    delete runtime.id;
    vi.advanceTimersByTime(5_000);
    expect(lit()).toBe(false);
    expect(m.state.paused).toBe(false);
  });
});

describe('loops', () => {
  const MARK = 'data-tagged-calm-loop';
  /** happy-dom runs no animations: an element reports the one given here. */
  function animated(frames: Keyframe[], iterations = Number.POSITIVE_INFINITY, pseudo = '') {
    const el = document.createElement('p');
    const effect = {
      target: el,
      pseudoElement: pseudo || null,
      getTiming: () => ({ iterations }),
      getKeyframes: () => frames.map((f) => ({ offset: 0, easing: 'linear', ...f })),
    };
    el.getAnimations = () => [{ effect } as unknown as Animation];
    document.body.append(el);
    return el;
  }
  const running = (...elements: Element[]) => {
    Object.defineProperty(document, 'getAnimations', {
      value: () => elements.flatMap((e) => e.getAnimations()),
      configurable: true,
    });
  };
  afterEach(() => running());

  it.each<[string, Keyframe]>([
    ['opacity', { opacity: '1' }],
    ['visibility', { visibility: 'visible' }],
    ['a scale', { transform: 'scale(1)' }],
    ['a move', { transform: 'translateX(0px)' }],
    ['a turn with a move', { transform: 'rotate(1deg) translateX(9px)' }],
    ['a colour', { color: 'rgb(0, 0, 0)' }],
    ['a height', { maxHeight: '10px' }],
  ])('keeps one that changes %s', (_what, frame) => {
    const el = animated([frame]);
    running(el);
    lightenPage('css');
    expect(el.hasAttribute(MARK)).toBe(true);
  });

  it.each<[string, Keyframe]>([
    ['a turn', { transform: 'rotate(360deg)' }],
    ['the rotate property', { rotate: '360deg' }],
    ['a shimmer', { backgroundPositionX: '100%' }],
    ['a border and shadow', { borderTopColor: 'red', boxShadow: 'none' }],
  ])('stops one that only makes %s', (_what, frame) => {
    const el = animated([frame]);
    running(el);
    lightenPage('css');
    expect(el.hasAttribute(MARK)).toBe(false);
  });

  it('stops an animation with an end, whatever it changes', () => {
    const el = animated([{ opacity: '1' }], 3);
    running(el);
    lightenPage('css');
    expect(el.hasAttribute(MARK)).toBe(false);
  });

  it('keeps one that starts later, on its pseudo-element, and unmarks on undo', () => {
    lightenPage('css');
    const el = animated([{ opacity: '1' }], Number.POSITIVE_INFINITY, '::after');
    const start = new Event('animationstart', { bubbles: true });
    Object.defineProperty(start, 'pseudoElement', { value: '::after' });
    el.dispatchEvent(start);
    expect(el.hasAttribute(`${MARK}-after`)).toBe(true);
    expect(el.hasAttribute(MARK)).toBe(false);
    lightenPage('off');
    expect(el.hasAttribute(`${MARK}-after`)).toBe(false);
  });
});
