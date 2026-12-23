import { useEffect, useState } from 'react';
import type { MessageMap } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

type State = MessageMap['groups.settings.get']['result']['settings'];

/** Settings, §7.9 "Tabs & groups": how workspaces open. */
export function WorkspacesCard({ transport }: { transport: PaletteTransport }) {
  const [settings, setSettings] = useState<State>();
  const [message, setMessage] = useState('');

  useEffect(() => {
    let alive = true;
    transport
      .send('groups.settings.get', {})
      .then((r) => alive && setSettings(r.settings))
      .catch(() => alive && setMessage('Could not read the workspace settings.'));
    return () => {
      alive = false;
    };
  }, [transport]);

  const save = async (patch: Partial<State>) => {
    try {
      setSettings((await transport.send('groups.settings.set', { patch })).settings);
      setMessage('Saved');
    } catch {
      setMessage('That did not work. Nothing was changed.');
    }
  };

  return (
    <section
      className="card bg-base-100 border border-base-300"
      aria-labelledby="settings-workspaces"
    >
      <div className="card-body gap-2">
        <h2 id="settings-workspaces" className="card-title text-base">
          Workspaces
        </h2>
        {settings ? (
          <>
            <label className="grid gap-1 text-sm">
              Opening a workspace
              <select
                className="select select-sm select-bordered"
                value={settings.workspaceOpen}
                onChange={(e) =>
                  void save({ workspaceOpen: e.target.value as State['workspaceOpen'] })
                }
              >
                <option value="group">Tab group here</option>
                <option value="window">New window</option>
              </select>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="toggle toggle-sm"
                checked={settings.collapseOthers}
                onChange={(e) => void save({ collapseOthers: e.target.checked })}
              />
              <span>Collapse other workspace groups</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="toggle toggle-sm"
                checked={settings.linkByTitle}
                onChange={(e) => void save({ linkByTitle: e.target.checked })}
              />
              <span>Reconnect workspace groups after a restart (same title and colour)</span>
            </label>
            <p className="text-xs opacity-70">
              Shared groups are never linked or changed; saved groups that are closed are invisible
              to extensions.
            </p>
          </>
        ) : null}
        <output aria-live="polite" className="text-sm min-h-5 block">
          {message}
        </output>
      </div>
    </section>
  );
}
