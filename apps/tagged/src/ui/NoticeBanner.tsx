import { useEffect, useState } from 'react';
import type { PaletteTransport } from './runtime-client';

/** Shows the worker's one-line notice once ("Tagged folder was deleted. Recreated it with 42 pages."), until dismissed. */
export function NoticeBanner({ transport }: { transport: PaletteTransport }) {
  const [notice, setNotice] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    let alive = true;
    transport
      .send('data.notice', {})
      .then((r) => {
        if (alive) setNotice(r.notice);
      })
      .catch(() => undefined); // no banner is better than a broken page
    return () => {
      alive = false;
    };
  }, [transport]);
  if (!notice) return null;
  return (
    <output className="alert alert-info alert-soft mx-6 mt-3" data-testid="notice">
      <span>{notice.text}</span>
      <button
        type="button"
        className="btn btn-xs"
        onClick={() => {
          const id = notice.id;
          setNotice(null);
          void transport.send('data.notice.dismiss', { id }).catch(() => undefined);
        }}
      >
        Dismiss
      </button>
    </output>
  );
}
