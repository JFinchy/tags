import { useEffect, useState } from 'react';
import type { Asked, Perms } from '../../perms';

/** Whether Chrome gives Tagged this access now. Undefined until it has said. */
export function useAccess(perms: Perms, what: Asked): boolean | undefined {
  const [has, setHas] = useState<boolean>();
  useEffect(() => {
    let alive = true;
    const read = () =>
      void perms.contains(what).then(
        (v) => alive && setHas(v),
        () => alive && setHas(false)
      );
    read();
    const off = perms.onChange(read);
    return () => {
      alive = false;
      off();
    };
  }, [perms, what]);
  return has;
}
