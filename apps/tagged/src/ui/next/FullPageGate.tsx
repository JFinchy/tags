import { useState } from 'react';
import type { FullSpot } from '../../background/full-spots';
import { Button } from './parts';
import { Screen } from './Screen';

export interface FullPageGateProps {
  spot: FullSpot;
  /** Left out where the place already says what this is about. */
  title?: string;
  reason: string;
  /** Says itself when it did not work. */
  onOpenFull: (spot: FullSpot) => Promise<void>;
  onBack?: () => void;
}

/**
 * Shown in the in-page dialog for actions reserved for the full page (`tags-zq9v` / `tags-wj8e`).
 * One press opens the full page at that exact spot.
 */
export function FullPageGate({ spot, title, reason, onOpenFull, onBack }: FullPageGateProps) {
  const [opening, setOpening] = useState(false);

  const open = async () => {
    setOpening(true);
    await onOpenFull(spot);
    setOpening(false);
  };

  const body = (
    <div className="empty" data-part="empty">
      <p>{reason}</p>
      <Button variant="go" disabled={opening} onClick={() => void open()}>
        Open the full page
      </Button>
    </div>
  );
  return title && onBack ? (
    <Screen title={title} onBack={onBack}>
      {body}
    </Screen>
  ) : (
    body
  );
}
