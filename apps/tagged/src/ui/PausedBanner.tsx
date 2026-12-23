import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

type Listed = MessageMap['calm.extensions']['result'];
const POLL_MS = 5_000;

/** What low power has turned off, with the way back (§7.14). Renders nothing otherwise. */
export function PausedBanner({ transport }: { transport: PaletteTransport }) {
  const [listed, setListed] = useState<Listed>();
  const [message, setMessage] = useState('');
  const alive = useRef(true);
  const load = useCallback(async () => {
    try {
      const r = await transport.send('calm.extensions', {});
      if (alive.current) setListed(r);
    } catch {
      // No banner is better than a broken page.
    }
  }, [transport]);
  useEffect(() => {
    alive.current = true;
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, [load]);

  if (!listed?.paused) return null;
  const names = (listed.extensions ?? []).filter((e) => e.paused).map((e) => e.name);
  const resume = async () => {
    try {
      const { paused } = await transport.send('calm.resume', {});
      setMessage(paused > 0 ? 'Some could not be turned on. Use chrome://extensions.' : '');
    } catch {
      setMessage('That did not work. Turn them on in chrome://extensions.');
    }
    await load();
  };
  return (
    <output className="alert alert-warning alert-soft mx-6 mt-3" data-testid="paused-extensions">
      {listed.granted ? (
        <>
          <span>Paused by low power: {names.join(', ')}.</span>
          <button type="button" className="btn btn-xs" onClick={() => void resume()}>
            Turn back on now
          </button>
          {message ? <span>{message}</span> : null}
        </>
      ) : (
        <span>
          Extensions Tagged paused are still off, and it no longer has access to turn them on.
          Enable them at chrome://extensions.
        </span>
      )}
    </output>
  );
}
