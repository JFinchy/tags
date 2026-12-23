export const LIGHTEN_ATTR = 'data-tagged-calm';
export const CALM_OFF_MESSAGE = 'tagged.calm.off';

const ON = ':root[data-tagged-calm]';

/**
 * The fixed stylesheet low power puts on pages (§7.14). Nothing else is ever inserted. It cuts
 * animations and transitions to almost nothing instead of stopping them, so end states are reached
 * and `animationend` and `transitionend` still fire: content is never left hidden. A loop has no end
 * state, so the page function marks those that may be all that shows something, and their
 * animations are left as the page has them. It applies only while the page function holds the
 * attribute, so it is inert once that has undone itself, even where the sheet can no longer be
 * removed.
 */
export const LIGHTEN_CSS = [
  `${ON},${ON} *,${ON} *::before,${ON} *::after{transition-duration:.001ms!important;transition-delay:0s!important;scroll-behavior:auto!important}`,
  `${ON}:not([data-tagged-calm-loop]),${ON} :not([data-tagged-calm-loop]),${ON} :not([data-tagged-calm-loop-before])::before,${ON} :not([data-tagged-calm-loop-after])::after{animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important}`,
].join('');

/** `media` also pauses decorative video while the page is hidden. */
export type Lighten = 'off' | 'css' | 'media';

/**
 * The fixed function low power runs in a page. Only decorative video is paused (muted, looping or
 * autoplaying, not live, not picture-in-picture, on a page with no live stream), never audio. What
 * it paused plays again when it is switched back, unless the page or the person changed it since.
 * A loop goes on unless it only changes things that cannot hide anything (a spinner's turn, a
 * shimmer, a border or shadow). It undoes itself when Tagged says so or can no longer be reached.
 *
 * It is serialised into the page, so it may use nothing from outside its own body.
 */
export function lightenPage(mode: Lighten): void {
  interface State {
    media(on: boolean): void;
    undo(): void;
  }
  const page = globalThis as typeof globalThis & {
    __taggedCalm?: State;
    chrome?: {
      runtime?: {
        id?: string;
        onMessage?: {
          addListener(listener: unknown): void;
          removeListener(listener: unknown): void;
        };
      };
    };
  };
  if (mode === 'off') {
    page.__taggedCalm?.undo();
    return;
  }
  if (!page.__taggedCalm) {
    const paused = new Map<HTMLVideoElement, { src: string; at: number }>();
    let pausing = false;
    const marks: Record<string, string> = {
      '': 'data-tagged-calm-loop',
      '::before': 'data-tagged-calm-loop-before',
      '::after': 'data-tagged-calm-loop-after',
    };
    const cosmetic = /^(backgroundPosition[XY]?|boxShadow|border\w*Color|outlineColor|rotate)$/;
    const turnOnly = /^\s*(none|(rotateZ?\([^()]*\)\s*)+)$/;
    const timingKeys = /^(offset|computedOffset|easing|composite)$/;
    /** A loop that changes anything able to hide: stopping it could leave content unseen. */
    const mayHide = (effect: KeyframeEffect) =>
      effect.getTiming().iterations === Number.POSITIVE_INFINITY &&
      effect
        .getKeyframes()
        .some((frame) =>
          Object.entries(frame).some(
            ([name, value]) =>
              !timingKeys.test(name) &&
              !cosmetic.test(name) &&
              !(name === 'transform' && turnOnly.test(String(value)))
          )
        );
    /** Marked first, so that the timing read is the page's own and not our stylesheet's. */
    const spare = (target: Element, pseudo: string) => {
      const mark = marks[pseudo];
      if (!mark || !target.getAnimations) return;
      target.setAttribute(mark, '');
      const loops = target.getAnimations({ subtree: true }).some((animation) => {
        const effect = animation.effect as KeyframeEffect;
        return (
          effect.target === target && (effect.pseudoElement ?? '') === pseudo && mayHide(effect)
        );
      });
      if (!loops) target.removeAttribute(mark);
    };
    const onAnimation = (event: Event) =>
      spare(event.target as Element, (event as AnimationEvent).pseudoElement ?? '');
    const hold = (v: HTMLVideoElement) => {
      if (!pausing || document.visibilityState !== 'hidden' || v.tagName !== 'VIDEO') return;
      if (v.paused || !v.muted || !(v.loop || v.autoplay)) return;
      if (document.pictureInPictureElement === v) return;
      // A live stream anywhere in the page: a call or a recorder. Leave all of it alone.
      for (const m of document.querySelectorAll('video,audio')) {
        if ((m as HTMLMediaElement).srcObject) return;
      }
      v.pause();
      paused.set(v, { src: v.currentSrc, at: v.currentTime });
    };
    const onPlay = (event: Event) => {
      const v = event.target as HTMLVideoElement;
      // Started while we are not pausing: it is the page's or the person's from now on.
      if (!pausing || document.visibilityState !== 'hidden') paused.delete(v);
      else hold(v);
    };
    const resume = () => {
      for (const [v, was] of paused) {
        if (!v.isConnected || !v.paused || !v.muted) continue;
        if (v.currentSrc !== was.src || v.currentTime !== was.at) continue;
        v.play()?.catch(() => undefined);
      }
      paused.clear();
    };
    const onMessage = (message: unknown, _sender: unknown, reply: (r: unknown) => void) => {
      if ((message as { type?: unknown } | null)?.type !== 'tagged.calm.off') return;
      page.__taggedCalm?.undo();
      reply(true);
    };
    document.addEventListener('play', onPlay, true);
    // Loops already running, then any that start later.
    for (const animation of document.getAnimations?.() ?? []) {
      const effect = animation.effect as KeyframeEffect | null;
      if (effect?.target) spare(effect.target, effect.pseudoElement ?? '');
    }
    document.addEventListener('animationstart', onAnimation, true);
    page.chrome?.runtime?.onMessage?.addListener(onMessage);
    // Removed, disabled or reloaded: the id goes, and nothing else would ever tell this copy.
    const alive = setInterval(() => {
      if (!page.chrome?.runtime?.id) page.__taggedCalm?.undo();
    }, 5_000);
    page.__taggedCalm = {
      media(on) {
        pausing = on;
        if (!on) {
          resume();
          return;
        }
        for (const v of document.querySelectorAll('video')) hold(v);
      },
      undo() {
        clearInterval(alive);
        document.removeEventListener('play', onPlay, true);
        document.removeEventListener('animationstart', onAnimation, true);
        for (const mark of Object.values(marks)) {
          for (const el of document.querySelectorAll(`[${mark}]`)) el.removeAttribute(mark);
        }
        page.chrome?.runtime?.onMessage?.removeListener(onMessage);
        document.documentElement.removeAttribute('data-tagged-calm');
        resume();
        delete page.__taggedCalm;
      },
    };
  }
  document.documentElement.setAttribute('data-tagged-calm', '');
  page.__taggedCalm.media(mode === 'media');
}
