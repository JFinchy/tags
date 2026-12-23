import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MessageMap } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

/** Optional access for low power, asked only from a click (§7.2). Injected for tests. */
export interface CalmPermissions {
  contains(p: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
  request(p: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
}

const browserPermissions: CalmPermissions = {
  contains: (p) => browser.permissions.contains(p as never),
  request: (p) => browser.permissions.request(p as never),
};

const ALL_SITES = { origins: ['<all_urls>'] };
const MANAGEMENT = { permissions: ['management'] };

type Listed = MessageMap['calm.extensions']['result'];
type Toggles = { lightenPages: boolean; pauseExtensions: boolean };

export function CalmSettings({
  transport,
  settings,
  save,
  permissions = browserPermissions,
}: {
  transport: PaletteTransport;
  settings: Toggles;
  save: (patch: Partial<Toggles>) => Promise<void>;
  permissions?: CalmPermissions;
}) {
  const [allSites, setAllSites] = useState(false);
  const [listed, setListed] = useState<Listed>();
  const [message, setMessage] = useState('');
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const [has, list] = await Promise.all([
        permissions.contains(ALL_SITES),
        transport.send('calm.extensions', {}),
      ]);
      if (!alive.current) return;
      setAllSites(has);
      setListed(list);
    } catch {
      if (alive.current) setMessage('Could not read what low power may do.');
    }
  }, [permissions, transport]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const toggle = (key: keyof Toggles, access: object, on: boolean) => {
    // The prompt is this click: nothing is awaited before `request`.
    const asked = on ? permissions.request(access) : Promise.resolve(true);
    void asked
      .then(async (ok) => {
        if (!ok) {
          setMessage('Access was not allowed, so this stays off.');
          return;
        }
        setMessage('');
        await save({ [key]: on });
        await load();
      })
      .catch(() => setMessage('That did not work. Nothing was changed.'));
  };

  const pick = async (id: string, on: boolean) => {
    const current = (listed?.extensions ?? []).filter((e) => e.picked).map((e) => e.id);
    try {
      await transport.send('calm.pick', {
        ids: on ? [...current, id] : current.filter((x) => x !== id),
      });
      await load();
    } catch {
      setMessage('That did not work. Nothing was changed.');
    }
  };

  const lighten = settings.lightenPages && allSites;
  const pause = settings.pauseExtensions && listed?.granted === true;
  return (
    <div className="grid gap-2" data-testid="calm-settings">
      <label className="flex items-center gap-3 cursor-pointer text-sm">
        <input
          type="checkbox"
          className="toggle toggle-sm"
          checked={lighten}
          onChange={(e) => toggle('lightenPages', ALL_SITES, e.target.checked)}
        />
        <span>
          Lighten open pages in low power
          <span className="block text-xs opacity-70">
            Cuts animations and transitions to almost nothing. Pauses silent, looping or autoplaying
            video in tabs you have not looked at for 5 minutes, and plays it again afterwards. Sound
            is never paused, and frames inside a page are left alone. Needs access to all sites.
            Never on private sites or incognito windows. Turning it off gives back that access,
            unless meaning search indexes every stashed page. Giving it back also stops the
            dead-link check, and may remove localhost, GitHub and dev-site access: reconnect those
            where you set them up.
          </span>
        </span>
      </label>
      <label className="flex items-center gap-3 cursor-pointer text-sm">
        <input
          type="checkbox"
          className="toggle toggle-sm"
          checked={pause}
          onChange={(e) => toggle('pauseExtensions', MANAGEMENT, e.target.checked)}
        />
        <span>
          Pause extensions I pick in low power
          <span className="block text-xs opacity-70">
            They are turned back on when low power ends. If you remove or turn off Tagged while
            extensions are paused, they stay off until you turn them on in chrome://extensions.
            Chrome asks to manage your extensions.
          </span>
        </span>
      </label>
      {pause ? (
        <ul className="grid gap-1" aria-label="Extensions to pause">
          {(listed?.extensions ?? []).map((e) => (
            <li key={e.id}>
              <label className="flex items-center gap-2 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  className="toggle toggle-xs"
                  checked={e.picked}
                  onChange={(ev) => void pick(e.id, ev.target.checked)}
                />
                <span>
                  {e.name}
                  {e.paused ? ' (paused now)' : e.enabled ? '' : ' (off)'}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
      {listed && !listed.granted && listed.paused > 0 ? (
        <p role="alert" className="text-sm text-warning">
          Extensions Tagged paused are still off, and it no longer has access to turn them on. Turn
          the setting on again, or enable them at chrome://extensions.
        </p>
      ) : null}
      {message ? <p className="text-sm">{message}</p> : null}
    </div>
  );
}
