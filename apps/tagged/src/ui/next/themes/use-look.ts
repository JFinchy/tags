import { useEffect, useState } from 'react';
import type { LookSettings } from '../../../domain/settings/look-settings';
import type { PaletteTransport } from '../../runtime-client';
import { onLiveChange } from '../live';

/** The stored look, followed while it is changed in another window. */
export function useLook(transport: PaletteTransport) {
  const [look, setLook] = useState<LookSettings>();
  useEffect(() => {
    let latest = 0;
    const read = () => {
      latest += 1;
      const own = latest;
      transport.send('settings.get', {}).then(
        (r) => own === latest && r?.look && setLook(r.look),
        () => undefined
      );
    };
    read();
    const off = onLiveChange(['settings'], read);
    return () => {
      latest = -1;
      off();
    };
  }, [transport]);
  return [look, setLook] as const;
}
