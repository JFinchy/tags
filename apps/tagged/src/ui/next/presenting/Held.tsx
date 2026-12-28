import { createContext, useContext } from 'react';
import { Button } from '../parts';
import { Screen } from '../Screen';

/** Stops presenting, from any screen. */
export const StopPresenting = createContext<() => void>(() => undefined);

/** In place of a screen the worker answers nothing for while presenting (`tags-70ck`). */
export function Held({ onBack }: { onBack: () => void }) {
  const stop = useContext(StopPresenting);
  return (
    <Screen title="Not shown while you present" onBack={onBack}>
      <p>This screen can show pages or notes you may not want to share.</p>
      <div className="line">
        {/* First in line, so that Enter never stops presenting. */}
        <Button variant="go" onClick={onBack}>
          Go back
        </Button>
        <Button onClick={stop}>Stop presenting</Button>
      </div>
    </Screen>
  );
}
