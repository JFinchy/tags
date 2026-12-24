/** One line on the other views while the setup is left partway. Dismissing it ends the setup. */
import { useEffect, useState } from 'react';
import type { PaletteTransport } from './runtime-client';

export function SetupBanner({
  transport,
  onResume,
}: {
  transport: PaletteTransport;
  onResume: () => void;
}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let alive = true;
    transport
      .send('setup.state', {})
      .then((s) => alive && setShow(s?.status === 'active'))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [transport]);

  if (!show) return null;
  return (
    <div className="alert alert-soft mx-6 mt-3 flex flex-wrap" data-testid="setup-banner">
      <span className="grow">Setting up Tagged is not finished.</span>
      <button type="button" className="btn btn-sm" onClick={onResume}>
        Resume setup
      </button>
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        onClick={() => {
          setShow(false);
          void transport.send('setup.save', { status: 'done' }).catch(() => undefined);
        }}
      >
        Dismiss
      </button>
    </div>
  );
}
