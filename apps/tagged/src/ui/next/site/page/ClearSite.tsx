import { ConfirmButton } from '../../ConfirmButton';
import type { SiteTools } from '../rule';

/** Clears what one exact address has stored, never its cookies. */
export const ClearSite: SiteTools['ClearSite'] = ({ transport, perms, origin, bar }) => {
  const clear = () => {
    // The prompt is this click: nothing is awaited before it.
    const asked = perms.request({ permissions: ['browsingData'] });
    void bar.run(async () => {
      if (!(await asked)) return 'Access was not allowed. Nothing was cleared.';
      const { status } = await transport.send('sites.clearData', { origin, confirm: true });
      return status === 'cleared'
        ? `Cleared what ${origin} had stored. Its cookies are still there.`
        : 'Access was not allowed. Nothing was cleared.';
    });
  };
  return (
    <ConfirmButton
      label="Clear this site’s data"
      sure={`Clear ${origin}`}
      disabled={bar.busy}
      onConfirm={clear}
    />
  );
};
