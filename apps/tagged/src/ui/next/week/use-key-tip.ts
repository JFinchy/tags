import { type RefObject, useEffect, useRef, useState } from 'react';
import type { PaletteTransport } from '../../runtime-client';

/**
 * The key to mention in the message that is showing: the third real click on a button that has one
 * (`tags-olsw`). A press of the key itself, or Enter on the button, is no click (`detail` is 0).
 */
export function useKeyTip(
  transport: PaletteTransport,
  box: RefObject<HTMLElement | null>,
  said: { text: string }
): string | undefined {
  /** `before`: what was said when it was clicked. The tip waits for the next message. */
  const [tip, setTip] = useState<{ key: string; before: object }>();
  const now = useRef(said);
  now.current = said;
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!e.detail || !(e.target instanceof Element)) return;
      const key = e.target.closest('button')?.querySelector('kbd')?.textContent?.trim() ?? '';
      const letter = /^(?:⌥|Alt\+)([A-Z])$/.exec(key)?.[1];
      if (!letter) return;
      const before = now.current;
      transport.send('tips.click', { key: letter }).then(
        ({ tell }) => {
          if (tell) setTip({ key, before });
        },
        () => undefined
      );
    };
    const el = box.current;
    el?.addEventListener('click', onClick, true);
    return () => el?.removeEventListener('click', onClick, true);
  }, [transport, box]);

  const showing = tip !== undefined && said.text !== '' && said !== tip.before;
  useEffect(() => {
    if (!showing) return;
    const mine = said;
    return () => {
      // Gone with the message it was in.
      if (now.current !== mine) setTip(undefined);
    };
  }, [showing, said]);
  return showing ? tip.key : undefined;
}
