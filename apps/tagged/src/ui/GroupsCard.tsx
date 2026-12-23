import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MessageMap } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

type State = MessageMap['groups.settings.get']['result']['settings'];

export const COLLAPSED_LABEL = {
  off: 'Never',
  '10m': 'After 10 minutes',
  '1h': 'After 1 hour',
} as const;

/** The optional permission and how the card asks for it; injected so tests need no real browser. */
export interface PermissionsPort {
  contains(): Promise<boolean>;
  request(): Promise<boolean>;
  remove(): Promise<boolean>;
}

export const browserNotificationPermission: PermissionsPort = {
  contains: () => browser.permissions.contains({ permissions: ['notifications'] }),
  request: () => browser.permissions.request({ permissions: ['notifications'] }),
  remove: () => browser.permissions.remove({ permissions: ['notifications'] }),
};

/** Settings, Tab groups and Snooze card (§7.11, §7.13). */
export function GroupsCard({
  transport,
  permissions = browserNotificationPermission,
}: {
  transport: PaletteTransport;
  permissions?: PermissionsPort;
}) {
  const [settings, setSettings] = useState<State>();
  const [notify, setNotify] = useState<boolean>();
  const [message, setMessage] = useState('');
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await transport.send('groups.settings.get', {});
      if (alive.current) setSettings(r.settings);
    } catch {
      if (alive.current) setMessage('Could not read the tab group settings.');
    }
    try {
      const has = await permissions.contains();
      if (alive.current) setNotify(has);
    } catch {
      if (alive.current) setNotify(false);
    }
  }, [transport, permissions]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const save = async (patch: Partial<State>) => {
    try {
      const r = await transport.send('groups.settings.set', { patch });
      setSettings(r.settings);
      setMessage('Saved');
    } catch {
      setMessage('That did not work. Nothing was changed.');
    }
  };

  // `permissions.request` only works inside a user gesture, so it is called straight from this
  // click handler, before anything is awaited.
  const onToggleNotify = (checked: boolean) => {
    const pending = checked ? permissions.request() : permissions.remove();
    pending
      .then((done) => {
        if (!alive.current) return;
        if (checked) {
          setNotify(done);
          setMessage(
            done ? 'Saved' : 'Notifications were not allowed. Tabs will still come back quietly.'
          );
        } else {
          setNotify(!done);
          setMessage('Saved');
        }
      })
      .catch(() => {
        if (alive.current) setMessage('That did not work. Nothing was changed.');
      });
  };

  return (
    <section
      className="card bg-base-100 border border-base-300"
      aria-labelledby="settings-groups"
      data-testid="groups-card"
    >
      <div className="card-body gap-2">
        <h2 id="settings-groups" className="card-title text-base">
          Tab groups and Snooze
        </h2>
        {!settings ? (
          message ? (
            <p role="alert" className="text-sm">
              {message}
            </p>
          ) : (
            <span className="loading loading-spinner" role="img" aria-label="Loading" />
          )
        ) : (
          <>
            <label className="grid gap-1 text-sm">
              Suspend a tab group once it has been collapsed
              <select
                className="select select-sm select-bordered"
                value={settings.suspendCollapsed}
                onChange={(e) => void save({ suspendCollapsed: e.target.value as never })}
              >
                {(Object.keys(COLLAPSED_LABEL) as Array<keyof typeof COLLAPSED_LABEL>).map((k) => (
                  <option key={k} value={k}>
                    {COLLAPSED_LABEL[k]}
                  </option>
                ))}
              </select>
              <span className="text-xs opacity-70">
                Unloads the tabs from memory; they reload when you open them. Tabs playing sound,
                the tab you are on, sites set to “keep loaded” and groups shared with other people
                are left alone.
              </span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="toggle toggle-sm"
                checked={notify === true}
                disabled={notify === undefined}
                onChange={(e) => onToggleNotify(e.target.checked)}
              />
              <span>
                Tell me when a snoozed tab comes back
                <span className="block text-xs opacity-70">
                  Asks the browser for permission to show one notification. Without it, snoozed tabs
                  still reopen quietly and the palette shows a note the next time you open it.
                </span>
              </span>
            </label>
            <output aria-live="polite" className="text-sm min-h-5 block">
              {message}
            </output>
          </>
        )}
      </div>
    </section>
  );
}
