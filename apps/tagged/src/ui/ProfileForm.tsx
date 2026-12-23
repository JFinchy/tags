import { type FormEvent, useEffect, useState } from 'react';
import type { MessageMap, ProfileView } from '../background/messages';
import type { PaletteTransport } from './runtime-client';

type SaveArgs = MessageMap['dev.profiles.save']['args'];
type CookieArg = NonNullable<SaveArgs['cookies']>[number];
type ItemKind = 'localStorage' | 'cookie';

function parseJsonObject(
  field: string,
  text: string
): { values?: Record<string, unknown>; error?: string } {
  if (text.trim() === '') return {};
  const error = `${field} must be a JSON object, e.g. {"theme":"dark"}.`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { error };
  return { values: parsed as Record<string, unknown> };
}

/** A cookie in the JSON box is a value, or an object with the value and its flags. */
const cookieArg = (name: string, given: unknown): CookieArg =>
  given !== null && typeof given === 'object'
    ? ({ ...given, name } as CookieArg)
    : { name, value: given as string };

/** One value already stored: never shown until asked for, blank replacement keeps it. */
function StoredValue({
  name,
  replacement,
  onReplace,
  onReveal,
  onRemove,
}: {
  name: string;
  replacement: string;
  onReplace: (value: string) => void;
  onReveal: () => Promise<string | undefined>;
  onRemove: () => void;
}) {
  const [revealed, setRevealed] = useState<string>();
  useEffect(() => {
    const clear = () => {
      if (document.visibilityState === 'hidden') setRevealed(undefined);
    };
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, []);
  return (
    <li className="grid gap-1 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        <code>{name}</code>
        <span className="opacity-70">saved</span>
        <button
          type="button"
          className="btn btn-xs btn-ghost"
          aria-label={`${revealed === undefined ? 'Reveal' : 'Hide'} ${name}`}
          onClick={() => {
            if (revealed !== undefined) setRevealed(undefined);
            else
              void onReveal().then((value) => {
                if (document.visibilityState !== 'hidden') setRevealed(value);
              });
          }}
        >
          {revealed === undefined ? 'Reveal' : 'Hide'}
        </button>
        <button
          type="button"
          className="btn btn-xs btn-ghost"
          aria-label={`Remove ${name}`}
          onClick={onRemove}
        >
          Remove
        </button>
      </span>
      {revealed === undefined ? null : <code className="break-all">{revealed}</code>}
      <input
        type="password"
        autoComplete="off"
        className="input input-sm input-bordered"
        aria-label={`New value for ${name}`}
        placeholder="New value (blank keeps the saved one)"
        value={replacement}
        onChange={(e) => onReplace(e.target.value)}
      />
    </li>
  );
}

/** Adds a profile, or edits `editing`. Remount it (by `key`) to change which. */
export function ProfileForm({
  transport,
  editing,
  busy,
  onSave,
  onCancel,
  onError,
}: {
  transport: PaletteTransport;
  editing?: ProfileView;
  busy: boolean;
  /** Resolves true when saved, so the fields clear. */
  onSave: (args: SaveArgs) => Promise<boolean>;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [pattern, setPattern] = useState(editing?.pattern ?? '');
  const [port, setPort] = useState(editing?.port === undefined ? '' : String(editing.port));
  const [keys, setKeys] = useState(editing?.localStorage ?? []);
  const [cookies, setCookies] = useState(editing?.cookies ?? []);
  const [replaced, setReplaced] = useState<Record<string, string>>({});
  const [localStorageText, setLocalStorageText] = useState('');
  const [cookiesText, setCookiesText] = useState('');

  const reveal = async (kind: ItemKind, key: string) => {
    if (!editing) return undefined;
    try {
      return (await transport.send('dev.profiles.reveal', { id: editing.id, kind, key })).value;
    } catch {
      onError('Could not read that value.');
      return undefined;
    }
  };

  const stored = (kind: ItemKind, key: string, onRemove: () => void) => (
    <StoredValue
      key={`${kind}:${key}`}
      name={key}
      replacement={replaced[`${kind}:${key}`] ?? ''}
      onReplace={(value) => setReplaced((r) => ({ ...r, [`${kind}:${key}`]: value }))}
      onReveal={() => reveal(kind, key)}
      onRemove={onRemove}
    />
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const local = parseJsonObject('localStorage', localStorageText);
    const added = parseJsonObject('Cookies', cookiesText);
    const error = local.error ?? added.error;
    if (error) {
      onError(error);
      return;
    }
    const localValues = {
      ...Object.fromEntries(keys.map((k) => [k, replaced[`localStorage:${k}`] || null])),
      ...local.values,
    } as Record<string, string | null>;
    const newCookies = Object.entries(added.values ?? {}).map(([k, v]) => cookieArg(k, v));
    const keptCookies = cookies
      .filter((c) => !newCookies.some((n) => n.name === c.name))
      .map((c): CookieArg => {
        const value = replaced[`cookie:${c.name}`];
        return value ? { ...c, value } : c;
      });
    const allCookies = [...keptCookies, ...newCookies];
    const saved = await onSave({
      ...(editing ? { id: editing.id } : {}),
      name: name.trim(),
      pattern: pattern.trim(),
      ...(port.trim() === '' ? {} : { port: Number(port) }),
      ...(Object.keys(localValues).length === 0 ? {} : { localStorage: localValues }),
      ...(allCookies.length === 0 ? {} : { cookies: allCookies }),
    });
    if (!saved || editing) return;
    setName('');
    setPattern('');
    setPort('');
    setLocalStorageText('');
    setCookiesText('');
  };

  return (
    <form className="grid gap-2 mt-2" onSubmit={(e) => void submit(e)}>
      <label className="grid gap-1 text-sm">
        Name
        <input
          className="input input-sm input-bordered"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="admin"
          required
        />
      </label>
      <label className="grid gap-1 text-sm">
        Pattern
        <input
          className="input input-sm input-bordered"
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          placeholder="http://localhost/* or https://staging.example.com/*"
          required
        />
      </label>
      <label className="grid gap-1 text-sm">
        Port (optional; blank means any port)
        <input
          type="number"
          min={1}
          max={65535}
          className="input input-sm input-bordered"
          value={port}
          onChange={(e) => setPort(e.target.value)}
          placeholder="3000"
        />
      </label>
      {port.trim() !== '' && (cookies.length > 0 || cookiesText.trim() !== '') ? (
        <p className="text-xs text-warning">
          Cookies ignore ports: a cookie set here is sent to every port on this host.
        </p>
      ) : null}
      {keys.length + cookies.length === 0 ? null : (
        <ul className="grid gap-2" aria-label="Saved values">
          {keys.map((k) =>
            stored('localStorage', k, () => setKeys((all) => all.filter((x) => x !== k)))
          )}
          {cookies.map((c) =>
            stored('cookie', c.name, () =>
              setCookies((all) => all.filter((x) => x.name !== c.name))
            )
          )}
        </ul>
      )}
      <label className="grid gap-1 text-sm">
        localStorage (optional JSON)
        <textarea
          className="textarea textarea-sm textarea-bordered"
          value={localStorageText}
          onChange={(e) => setLocalStorageText(e.target.value)}
          placeholder='{"theme":"dark"}'
          rows={2}
        />
      </label>
      <label className="grid gap-1 text-sm">
        Cookies (optional JSON)
        <textarea
          className="textarea textarea-sm textarea-bordered"
          value={cookiesText}
          onChange={(e) => setCookiesText(e.target.value)}
          placeholder='{"session":"test-user"}'
          rows={2}
        />
      </label>
      <p className="text-xs opacity-70">
        Cookies are session cookies with path /, SameSite Lax and HttpOnly. To change that, give an
        object: {'{"sid":{"value":"x","httpOnly":false,"secure":true,"sameSite":"strict",'}
        {'"expiresInDays":7,"path":"/app"}}'}
      </p>
      <div className="flex gap-2">
        <button type="submit" className="btn btn-sm" disabled={busy}>
          {editing ? 'Save profile' : 'Add profile'}
        </button>
        {editing ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
