import { useEffect, useRef, useState } from 'react';
import { getDefaultExtensionTransport, type PaletteTransport } from '../runtime-client';
import type { PaletteSurface } from '../TaggedApp';
import './next.css';

// Tailwind must not read this folder (assets/tailwind.css). tests/dialog.test.ts looks for this
// class in the old stylesheet: [--ui-next-canary:1]

interface NextAppProps {
  surface: PaletteSurface;
  /** Turns the switch off and shows the old interface; rejects when that cannot be saved. */
  onUseOld: () => Promise<void>;
  transport?: PaletteTransport;
}

/** A placeholder: the frame and its screens are later tickets. */
export function NextApp({
  surface,
  onUseOld,
  transport = getDefaultExtensionTransport(),
}: NextAppProps) {
  const [problem, setProblem] = useState('');
  const back = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLElement>(null);

  // The dialog and the popup open with the keyboard: give it to the only control.
  useEffect(() => {
    if (surface !== 'full-tab') back.current?.focus();
  }, [surface]);

  // The dialog covers the website, so it has to be closable: by Escape wherever the focus is, and
  // by a click outside the box. Chrome closes the popup itself.
  useEffect(() => {
    if (surface !== 'popover') return;
    const close = () =>
      transport
        .send('popover.close', {})
        .catch(() => setProblem('Could not close. Press Esc again to retry.'));
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      void close();
    };
    const onClick = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) void close();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('click', onClick);
    };
  }, [surface, transport]);

  return (
    <main ref={box} className={`tagged-next tagged-next-${surface}`}>
      <h1>New interface</h1>
      <button
        ref={back}
        type="button"
        onClick={() => {
          onUseOld().catch(() => setProblem('Could not switch back. Try again.'));
        }}
      >
        Use the old interface
      </button>
      {problem ? <p role="alert">{problem}</p> : null}
    </main>
  );
}
