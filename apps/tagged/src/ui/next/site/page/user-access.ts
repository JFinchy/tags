import type { ProfileView } from '../../../../background/messages';
import { profileOrigin } from '../../../../domain/dev/profiles';
import type { PaletteTransport } from '../../../runtime-client';
import type { Asked, Perms } from '../../perms';

const COOKIES = ['cookies'];

/** What a test user needs: its one address, and cookies when it has any. */
export const accessFor = (pattern: string, cookies: boolean): Asked => ({
  origins: [profileOrigin(pattern)],
  ...(cookies ? { permissions: COOKIES } : {}),
});
export const accessOf = (u: ProfileView): Asked => accessFor(u.pattern, u.cookies.length > 0);

/**
 * Asks Chrome, inside the click: nothing is awaited before it. `giveBack` returns what this got
 * and nothing else needs, for when the work it was for did not happen.
 */
export function askFor(perms: Perms, transport: PaletteTransport, access: Asked) {
  const has = (what: Asked) => perms.contains(what).catch(() => true);
  const held = has({ origins: access.origins });
  const heldCookies = has({ permissions: COOKIES });
  const given = perms.request(access).catch(() => false);
  return {
    given,
    async giveBack() {
      if (!(await given)) return;
      const { users } = await transport.send('users.list', {});
      const origin = access.origins?.[0] as string;
      if (!(await held) && !users.some((u) => profileOrigin(u.pattern) === origin)) {
        await perms.remove({ origins: [origin] }).catch(() => false);
      }
      if (access.permissions && !(await heldCookies) && !users.some((u) => u.cookies.length)) {
        await perms.remove({ permissions: COOKIES }).catch(() => false);
      }
    },
  };
}

/** Gives back a website no test user names any more. This computer's own pages stay: AI uses them. */
export async function releaseSite(perms: Perms, transport: PaletteTransport, pattern: string) {
  const origin = profileOrigin(pattern);
  if (!origin.startsWith('https://')) return;
  const { users } = await transport.send('users.list', {});
  if (users.some((u) => profileOrigin(u.pattern) === origin)) return;
  await perms.remove({ origins: [origin] }).catch(() => false);
}
