import { useState } from 'react';
import { Button, pressOnce } from './parts';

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
      {...pressOnce(() => {
        setAsking(!asking);
        if (asking) onConfirm();
      })}
    >
      {asking ? sure : label}
    </Button>
  );
}
