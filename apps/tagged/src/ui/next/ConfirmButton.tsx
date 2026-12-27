import { useState } from 'react';
import { Button } from './parts';

/**
 * The first press asks, the second does it. Moving away takes the question back. The rest of a
 * double click, or of holding Enter, answers nothing: the question could not be read yet.
 */
export function ConfirmButton({
  label,
  sure,
  disabled,
  onConfirm,
}: {
  label: string;
  sure: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <Button
      variant={asking ? 'bad' : 'default'}
      disabled={disabled}
      onBlur={() => setAsking(false)}
      onKeyDown={(e) => {
        if (e.repeat) e.preventDefault();
      }}
      onClick={(e) => {
        if (e.detail > 1) return;
        setAsking(!asking);
        if (asking) onConfirm();
      }}
    >
      {asking ? sure : label}
    </Button>
  );
}
