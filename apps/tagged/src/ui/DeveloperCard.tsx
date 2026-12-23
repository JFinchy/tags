import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MessageMap, ProfileView } from '../background/messages';
import { profileOrigin, validateProfilePattern } from '../domain/dev/profiles';
import { DeveloperOptions } from './DeveloperOptions';
import { ProfileForm } from './ProfileForm';
import type { PaletteTransport } from './runtime-client';
import { SiteData } from './SiteData';

type DevItem = MessageMap['dev.list']['result']['items'][number];

/**
 * The profile-access permission (§7.2): optional `cookies` plus the two default scoped hosts,
 * requested only from this card's click — never at install. Injected so tests need no browser.
 */
export interface DevPermissionsPort {
  contains(): Promise<boolean>;
  request(): Promise<boolean>;
  /** `keep` is a loopback host something else uses (local AI): it is not given back. */
  remove(keep?: string): Promise<boolean>;
  /** Access can go from elsewhere: Settings > Search, or the browser's own settings. */
  onChange?(listener: () => void): () => void;
}

const PROFILE_ORIGINS = ['http://localhost/*', 'http://127.0.0.1/*'] as const;

const profileRequest = () => ({ permissions: ['cookies'], origins: [...PROFILE_ORIGINS] });
type ProfileRequest = ReturnType<typeof profileRequest>;

/**
 * `permissions.request` only works inside a user gesture, so it is called straight from the
 * toggle's click handler, before anything is awaited (§7.2: prompt when the feature is enabled).
 */
export const devPermissionsPort = (api: {
  contains(request: ProfileRequest): Promise<boolean>;
  request(request: ProfileRequest): Promise<boolean>;
  remove(request: ProfileRequest): Promise<boolean>;
}): DevPermissionsPort => ({
  contains: () => api.contains(profileRequest()),
  request: () => api.request(profileRequest()),
  remove: (keep) => {
    const all = profileRequest();
    return api.remove({ ...all, origins: all.origins.filter((o) => o !== keep) });
  },
});

export const profileAccessPermission: DevPermissionsPort = {
  ...devPermissionsPort({
    contains: (r) => browser.permissions.contains(r as never),
    request: (r) => browser.permissions.request(r as never),
    remove: (r) => browser.permissions.remove(r as never),
  }),
  onChange: (listener) => {
    const events = [browser?.permissions?.onAdded, browser?.permissions?.onRemoved];
    for (const event of events) event?.addListener(listener);
    return () => {
      for (const event of events) event?.removeListener(listener);
    };
  },
};

/**
 * Host access for profiles on hosts the person added (§7.2): exactly one origin per request,
 * always from a click, never all sites.
 */
export interface HostAccess {
  origins?: string[];
  permissions?: string[];
}
export interface HostPermissionsPort {
  contains(access: HostAccess): Promise<boolean>;
  request(access: HostAccess): Promise<boolean>;
  remove(access: HostAccess): Promise<boolean>;
}

export const hostAccessPermission: HostPermissionsPort = {
  contains: (r) => browser.permissions.contains(r as never),
  request: (r) => browser.permissions.request(r as never),
  remove: (r) => browser.permissions.remove(r as never),
};

const accessFor = (origin: string, cookies: boolean): HostAccess => ({
  origins: [origin],
  ...(cookies ? { permissions: ['cookies'] } : {}),
});

/** The access a profile save should ask for: https hosts only (loopback has its own toggle). */
function accessToRequest(args: MessageMap['dev.profiles.save']['args']): HostAccess | undefined {
  try {
    validateProfilePattern(args.pattern);
  } catch {
    return undefined;
  }
  if (!args.pattern.startsWith('https://')) return undefined;
  return accessFor(profileOrigin(args.pattern), (args.cookies?.length ?? 0) > 0);
}

function DevItemList({
  label,
  empty,
  testId,
  items,
  busy,
  onDelete,
  onEdit,
  disconnected,
  onReconnect,
  onClear,
}: {
  label: string;
  empty: string;
  testId: string;
  items: readonly DevItem[] | undefined;
  busy: boolean;
  onDelete: (item: DevItem) => void;
  onEdit: (item: DevItem) => void;
  /** Ids whose host access is missing. */
  disconnected?: ReadonlySet<string>;
  onReconnect?: (item: DevItem) => void;
  /** Environments only: ask to clear the site data of its origin. */
  onClear?: (item: DevItem) => void;
}) {
  if (items === undefined) {
    return <span className="loading loading-spinner" role="img" aria-label="Loading" />;
  }
  if (items.length === 0) return <p className="text-sm opacity-70">{empty}</p>;
  return (
    <ul className="grid gap-1" aria-label={label}>
      {items.map((item) => (
        <li
          key={item.id}
          className="flex items-center justify-between gap-2 text-sm"
          data-testid={`${testId}-${item.name}`}
        >
          <span>
            <strong>{item.name}</strong> <code className="text-xs opacity-70">{item.detail}</code>
          </span>
          <span className="flex gap-1">
            {onReconnect && disconnected?.has(item.id) ? (
              <button
                type="button"
                className="btn btn-xs btn-warning btn-soft"
                disabled={busy}
                aria-label={`Reconnect ${item.name}`}
                onClick={() => onReconnect(item)}
              >
                Reconnect
              </button>
            ) : null}
            {onClear ? (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={busy}
                aria-label={`Clear site data for ${item.name}`}
                onClick={() => onClear(item)}
              >
                Clear data
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              disabled={busy}
              aria-label={`Edit ${item.name}`}
              onClick={() => onEdit(item)}
            >
              Edit
            </button>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              disabled={busy}
              aria-label={`Delete ${item.name}`}
              onClick={() => onDelete(item)}
            >
              Delete
            </button>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A two-field "label + value" form, shared by environments and query presets. */
function PairForm({
  first,
  second,
  submit,
  busy,
  editing,
  onSave,
  onCancel,
}: {
  first: { label: string; placeholder: string };
  second: { label: string; placeholder: string };
  submit: string;
  busy: boolean;
  /** The row being edited; remount (by `key`) to change it. */
  editing?: DevItem;
  /** Resolves true when saved, so the fields clear. */
  onSave: (first: string, second: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [a, setA] = useState(editing?.name ?? '');
  const [b, setB] = useState(editing?.detail ?? '');
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(a.trim(), b.trim()).then((saved) => {
          if (!saved || editing) return;
          setA('');
          setB('');
        });
      }}
    >
      <label className="grid gap-1 text-sm">
        {first.label}
        <input
          className="input input-sm input-bordered"
          value={a}
          onChange={(e) => setA(e.target.value)}
          placeholder={first.placeholder}
          required
        />
      </label>
      <label className="grid gap-1 text-sm">
        {second.label}
        <input
          className="input input-sm input-bordered"
          value={b}
          onChange={(e) => setB(e.target.value)}
          placeholder={second.placeholder}
          required
        />
      </label>
      <div className="flex gap-2">
        <button type="submit" className="btn btn-sm" disabled={busy}>
          {submit}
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

export function DeveloperCard({
  transport,
  permissions = profileAccessPermission,
  hosts = hostAccessPermission,
}: {
  transport: PaletteTransport;
  permissions?: DevPermissionsPort;
  hosts?: HostPermissionsPort;
}) {
  const [disconnected, setDisconnected] = useState<ReadonlySet<string>>(new Set());
  const [items, setItems] = useState<DevItem[]>();
  const [granted, setGranted] = useState<boolean>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<DevItem>();
  const [clearing, setClearing] = useState<DevItem>();
  const [editingProfile, setEditingProfile] = useState<ProfileView>();
  const alive = useRef(true);
  const profiles = items?.filter((item) => item.kind === 'profile');

  const load = useCallback(async () => {
    try {
      const r = await transport.send('dev.list', { filter: '' });
      if (alive.current) setItems(r.items);
      const missing = await Promise.all(
        r.items.map(async (item) => {
          if (item.origin === undefined) return undefined;
          const access = accessFor(item.origin, item.cookies === true);
          return (await hosts.contains(access).catch(() => false)) ? undefined : item.id;
        })
      );
      if (alive.current) {
        setDisconnected(new Set(missing.filter((id): id is string => id !== undefined)));
      }
    } catch {
      if (alive.current) {
        setItems((prev) => prev ?? []);
        setMessage('Could not read your developer settings.');
      }
    }
    try {
      const has = await permissions.contains();
      if (alive.current) setGranted(has);
    } catch {
      if (alive.current) setGranted(false);
    }
  }, [transport, permissions, hosts]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  useEffect(() => permissions.onChange?.(() => void load()), [permissions, load]);

  /** The loopback host local AI is set up to use, if any. */
  const aiHost = async (): Promise<string | undefined> => {
    const ai = await transport.send('ai.status', {});
    return ai && ai.server !== 'off' ? `http://${new URL(ai.url).hostname}/*` : undefined;
  };

  // The prompt is this click: no await before `request` (§7.2). Giving access back needs none.
  const onToggleAccess = (checked: boolean) => {
    let kept: string | undefined;
    const pending = checked
      ? permissions.request()
      : aiHost().then((host) => {
          kept = host;
          return permissions.remove(host);
        });
    pending
      .then((done) => {
        if (!alive.current) return;
        if (checked) {
          setGranted(done);
          setMessage(
            done
              ? 'Profile access allowed.'
              : 'Profile access was not allowed. Profiles cannot run on a page without it.'
          );
        } else {
          setGranted(!done);
          setMessage(
            kept
              ? `Profile access revoked. ${kept} stays allowed, because local AI uses it.`
              : 'Profile access revoked.'
          );
        }
      })
      .catch(() => {
        if (alive.current) setMessage('That did not work. Nothing was changed.');
      });
  };

  /** One save: show the validation message or "Saved", then reread. True when saved. */
  const save = async (send: () => Promise<{ error?: string }>): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await send();
      if (!alive.current) return false;
      if (r.error) {
        setMessage(r.error);
        return false;
      }
      setMessage('Saved');
      await load();
      return true;
    } catch {
      if (alive.current) setMessage('That did not work. Nothing was changed.');
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  /** Gives back an https host no profile names any more. Localhost has its own switch. */
  const releaseHost = async (origin: string) => {
    if (!origin.startsWith('https://')) return;
    const { items: now } = await transport.send('dev.list', { filter: '' });
    if (now.some((i) => i.origin === origin)) return;
    await hosts.remove({ origins: [origin] }).catch(() => false);
  };

  /** Gives back what a refused save got and Tagged did not already hold. */
  const releaseRefused = async (access: HostAccess, held: boolean, heldCookies: boolean) => {
    const origin = access.origins?.[0];
    if (!held && origin) await releaseHost(origin);
    if (heldCookies || !access.permissions) return;
    const { items: now } = await transport.send('dev.list', { filter: '' });
    if (now.some((i) => i.cookies)) return;
    await hosts.remove({ permissions: access.permissions }).catch(() => false);
  };

  const saveProfile = async (args: MessageMap['dev.profiles.save']['args']) => {
    // Asked inside the submit click: nothing is awaited before `request` (§7.2). What was
    // already held is asked first, so the answer is from before the prompt.
    const access = accessToRequest(args);
    const has = (a: HostAccess) => hosts.contains(a).catch(() => true);
    const held = access ? has({ origins: access.origins }) : undefined;
    const heldCookies = access?.permissions ? has({ permissions: access.permissions }) : undefined;
    const asked = access ? hosts.request(access).catch(() => false) : undefined;
    const before = editingProfile?.id === args.id ? editingProfile?.pattern : undefined;
    const saved = await save(() => transport.send('dev.profiles.save', args));
    if (saved && alive.current) setEditingProfile(undefined);
    if (saved && before && before !== args.pattern && before.startsWith('https://')) {
      await releaseHost(profileOrigin(before));
    }
    if (access && asked) {
      const granted = await asked;
      if (!saved && granted) {
        await releaseRefused(access, (await held) === true, (await heldCookies) === true);
      }
      await load();
      if (saved && !granted && alive.current) {
        setMessage('Saved. Access was not allowed, so the profile cannot run until you reconnect.');
      }
    }
    return saved;
  };

  const reconnect = (item: DevItem) => {
    if (item.origin === undefined) return;
    hosts
      .request(accessFor(item.origin, item.cookies === true))
      .then(async (granted) => {
        await load();
        if (alive.current) setMessage(granted ? 'Reconnected.' : 'Access was not allowed.');
      })
      .catch(() => {
        if (alive.current) setMessage('That did not work. Nothing was changed.');
      });
  };

  const editProfile = async (item: DevItem) => {
    try {
      const r = await transport.send('dev.profiles.get', { id: item.id });
      if (alive.current) setEditingProfile(r.profile);
    } catch {
      if (alive.current) setMessage('Could not read that profile.');
    }
  };

  /** The row of `kind` being edited, which its form saves over. */
  const editingOf = (kind: DevItem['kind']) => (editing?.kind === kind ? editing : undefined);
  const idArg = (kind: DevItem['kind']) => {
    const id = editingOf(kind)?.id;
    return id === undefined ? {} : { id };
  };
  const done = (saved: boolean) => {
    if (saved && alive.current) setEditing(undefined);
    return saved;
  };

  const saveEnvironment = async (label: string, origin: string) =>
    done(
      await save(() =>
        transport.send('dev.environments.save', { ...idArg('environment'), label, origin })
      )
    );

  const savePreset = async (title: string, query: string) =>
    done(
      await save(() =>
        transport.send('dev.presets.save', {
          ...idArg('preset'),
          name: title,
          params: Object.fromEntries(new URLSearchParams(query)),
        })
      )
    );

  const remove = async (item: DevItem) => {
    // `!pr` rows are computed, never listed here.
    if (item.kind === 'pr') return;
    setBusy(true);
    try {
      const op = (
        {
          environment: 'dev.environments.delete',
          preset: 'dev.presets.delete',
          profile: 'dev.profiles.delete',
        } as const
      )[item.kind];
      await transport.send(op, { id: item.id });
      // Give back an added host once no other profile needs it.
      const { origin } = item;
      if (
        origin?.startsWith('https://') &&
        !items?.some((i) => i.id !== item.id && i.origin === origin)
      ) {
        await hosts.remove({ origins: [origin] }).catch(() => false);
      }
      if (alive.current) {
        setEditing((e) => (e?.id === item.id ? undefined : e));
        setEditingProfile((p) => (p?.id === item.id ? undefined : p));
      }
      if (alive.current) setMessage(`Deleted ${item.name}`);
      await load();
    } catch {
      if (alive.current) setMessage('That did not work. Nothing was changed.');
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <section
      className="card bg-base-100 border border-base-300"
      aria-labelledby="settings-developer"
      data-testid="developer-card"
    >
      <div className="card-body gap-2">
        <h2 id="settings-developer" className="card-title text-base">
          Developer
        </h2>
        <DeveloperOptions transport={transport} />
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            className="toggle toggle-sm"
            checked={granted === true}
            disabled={granted === undefined || busy}
            onChange={(e) => onToggleAccess(e.target.checked)}
          />
          <span>
            Profile access for localhost
            <span className="block text-xs opacity-70">
              Lets profiles inject localStorage and cookies on http://localhost/* and
              http://127.0.0.1/*, and lets Tagged read cookies there. A profile on an https host
              asks for that one host when you save it. Asked when you turn this on, never at
              install.
            </span>
          </span>
        </label>

        <h3 className="text-sm font-semibold mt-2">Environments</h3>
        <DevItemList
          label="Environments"
          empty="No environments yet."
          testId="environment"
          items={items?.filter((item) => item.kind === 'environment')}
          busy={busy}
          onDelete={(item) => void remove(item)}
          onEdit={setEditing}
          onClear={setClearing}
        />
        {clearing ? (
          <SiteData
            key={clearing.id}
            transport={transport}
            environment={clearing}
            onDone={(done) => {
              setClearing(undefined);
              if (done) setMessage(done);
            }}
          />
        ) : null}
        <PairForm
          key={editingOf('environment')?.id ?? 'new-environment'}
          editing={editingOf('environment')}
          first={{ label: 'Environment label', placeholder: 'staging' }}
          second={{ label: 'Environment origin', placeholder: 'https://staging.example.com' }}
          submit={editingOf('environment') ? 'Save environment' : 'Add environment'}
          busy={busy}
          onSave={saveEnvironment}
          onCancel={() => setEditing(undefined)}
        />

        <h3 className="text-sm font-semibold mt-2">Query presets</h3>
        <DevItemList
          label="Query presets"
          empty="No query presets yet."
          testId="preset"
          items={items?.filter((item) => item.kind === 'preset')}
          busy={busy}
          onDelete={(item) => void remove(item)}
          onEdit={setEditing}
        />
        <PairForm
          key={editingOf('preset')?.id ?? 'new-preset'}
          editing={editingOf('preset')}
          first={{ label: 'Preset title', placeholder: 'debug' }}
          second={{ label: 'Preset query', placeholder: 'debug=1&preview=on' }}
          submit={editingOf('preset') ? 'Save preset' : 'Add preset'}
          busy={busy}
          onSave={savePreset}
          onCancel={() => setEditing(undefined)}
        />

        <h3 className="text-sm font-semibold mt-2">Profiles</h3>
        <DevItemList
          label="Profiles"
          empty="No profiles yet."
          testId="profile"
          items={profiles}
          busy={busy}
          onDelete={(item) => void remove(item)}
          onEdit={(item) => void editProfile(item)}
          disconnected={disconnected}
          onReconnect={reconnect}
        />

        <ProfileForm
          key={editingProfile?.id ?? 'new-profile'}
          transport={transport}
          editing={editingProfile}
          busy={busy}
          onSave={saveProfile}
          onCancel={() => setEditingProfile(undefined)}
          onError={setMessage}
        />

        <output aria-live="polite" className="text-sm min-h-5 block">
          {message}
        </output>
      </div>
    </section>
  );
}
