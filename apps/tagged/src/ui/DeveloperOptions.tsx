import type { WorkProvider } from '@tag-manager/url';
import { useCallback, useEffect, useState } from 'react';
import type {
  DeveloperSettings,
  DeveloperSettingsPatch,
} from '../domain/settings/developer-settings';
import type { PaletteTransport } from './runtime-client';

export const PROVIDERS: ReadonlyArray<[WorkProvider, string]> = [
  ['github', 'GitHub'],
  ['gitlab', 'GitLab'],
  ['bitbucket', 'Bitbucket'],
  ['jira', 'Jira'],
  ['linear', 'Linear'],
  ['shortcut', 'Shortcut'],
  ['asana', 'Asana'],
  ['sentry', 'Sentry'],
  ['vercel', 'Vercel'],
  ['netlify', 'Netlify'],
  ['custom', 'Ticket keys in titles'],
];

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-3 cursor-pointer">
      <input
        type="checkbox"
        className="toggle toggle-sm"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {label}
        {hint ? <span className="block text-xs opacity-70">{hint}</span> : null}
      </span>
    </label>
  );
}

/** The Developer integrations switches (§7.9, §7.17). Nothing here needs a permission. */
export function DeveloperOptions({ transport }: { transport: PaletteTransport }) {
  const [settings, setSettings] = useState<DeveloperSettings>();
  const [prefix, setPrefix] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    transport
      .send('developer.get', {})
      .then((r) => {
        if (alive) setSettings(r.settings);
      })
      .catch(() => {
        if (alive) setError('Could not read your developer settings.');
      });
    return () => {
      alive = false;
    };
  }, [transport]);

  const set = useCallback(
    async (patch: DeveloperSettingsPatch): Promise<boolean> => {
      setBusy(true);
      try {
        setSettings((await transport.send('developer.set', { patch })).settings);
        setError('');
        return true;
      } catch {
        setError('That was not saved. A prefix is letters and digits, like ENG.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [transport]
  );

  if (!settings) return error ? <p className="text-sm">{error}</p> : null;
  const off = busy || !settings.enabled;
  return (
    <div className="grid gap-2" data-testid="developer-options">
      <Toggle
        label="Developer features"
        hint="Work-item chips, auto-tags, threads and dev searches, from addresses and tab titles only."
        checked={settings.enabled}
        disabled={busy}
        onChange={(enabled) => void set({ enabled })}
      />
      <Toggle
        label="Auto-tags for pull requests and tickets"
        hint="Stashing adds #pr and a #repo tag, or the ticket key."
        checked={settings.autoTags}
        disabled={off}
        onChange={(autoTags) => void set({ autoTags })}
      />
      <Toggle
        label="Treat pull request sub-pages as one page"
        checked={settings.subPagesAsOne}
        disabled={off}
        onChange={(subPagesAsOne) => void set({ subPagesAsOne })}
      />
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1" disabled={off}>
        <legend className="text-sm font-semibold">Providers recognised</legend>
        {PROVIDERS.map(([id, name]) => (
          <label key={id} className="flex items-center gap-1 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={settings.providers[id]}
              onChange={(e) => void set({ providers: { [id]: e.target.checked } })}
            />
            {name}
          </label>
        ))}
      </fieldset>
      <h3 className="text-sm font-semibold">Ticket key prefixes</h3>
      <p className="text-xs opacity-70">
        Only these count as ticket keys in titles. Learned from tickets you open, or add your own.
      </p>
      <ul className="flex flex-wrap gap-1" aria-label="Ticket key prefixes">
        {settings.prefixes.map((p) => (
          <li key={p} className="badge badge-ghost gap-1">
            {p}
            <button
              type="button"
              aria-label={`Remove prefix ${p}`}
              disabled={off}
              onClick={() => void set({ prefixes: settings.prefixes.filter((x) => x !== p) })}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const value = prefix.trim();
          if (!value) return;
          void set({ prefixes: [...settings.prefixes, value] }).then((ok) => {
            if (ok) setPrefix('');
          });
        }}
      >
        <input
          className="input input-sm input-bordered"
          aria-label="New ticket prefix"
          placeholder="ENG"
          value={prefix}
          disabled={off}
          onChange={(e) => setPrefix(e.target.value)}
        />
        <button type="submit" className="btn btn-sm" disabled={off}>
          Add prefix
        </button>
      </form>
      {error ? <p className="text-xs text-error">{error}</p> : null}
    </div>
  );
}
