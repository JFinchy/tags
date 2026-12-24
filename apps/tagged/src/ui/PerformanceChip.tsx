import { useEffect, useState } from 'react';
import type { MessageMap } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

type Status = MessageMap['performance.status']['result'];

/** A small chip: low power is on, and/or tabs are flagged as heavy. Renders nothing otherwise. */
export function PerformanceChip({ transport }: { transport: PaletteTransport }) {
  const [status, setStatus] = useState<Status>();
  useEffect(() => {
    let alive = true;
    transport.send('performance.status', {}).then(
      (s) => alive && setStatus(s),
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport]);
  if (!status || (!status.lowPower.on && status.flagged === 0)) return null;
  return (
    // Padded clear of the dialog's rounded corner.
    <div className="flex gap-2 px-4 pt-3 text-xs" data-testid="performance-chip">
      {status.lowPower.on ? <span className="badge badge-sm badge-warning">Low power</span> : null}
      {status.flagged > 0 ? (
        <span className="badge badge-sm badge-soft badge-warning">
          {status.flagged} heavy {status.flagged === 1 ? 'tab' : 'tabs'}
        </span>
      ) : null}
    </div>
  );
}
