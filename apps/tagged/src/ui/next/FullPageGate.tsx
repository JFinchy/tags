import { useState } from 'react';
import type { FullSpot } from '../../background/full-spots';
import { Button } from './parts';

export interface FullPageGateProps {
  spot: FullSpot;
  title: string;
  reason: string;
  onOpenFull: (spot: FullSpot) => Promise<void>;
  onBack: () => void;
}

/**
 * Shown in the in-page dialog for actions reserved for the full page (`tags-zq9v` / `tags-wj8e`).
 * One press opens the full page at that exact spot.
 */
export function FullPageGate({ spot, title, reason, onOpenFull, onBack }: FullPageGateProps) {
  const [opening, setOpening] = useState(false);

  const open = async () => {
    setOpening(true);
    try {
      await onOpenFull(spot);
    } catch {
      // The frame says so.
    } finally {
      setOpening(false);
    }
  };

  return (
    <section className="panel" data-part="panel" aria-label={title}>
      <div className="panel-head" data-part="panel-head">
        <h2 data-part="panel-title">{title}</h2>
        <Button onClick={onBack}>Back</Button>
      </div>
      <p className="soft">{reason}</p>
      <div className="panel-actions">
        <Button variant="go" disabled={opening} onClick={() => void open()}>
          Open the full page
        </Button>
      </div>
    </section>
  );
}
