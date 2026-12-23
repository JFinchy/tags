import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MessageMap } from '../background/messages';
import { ruleText } from './OffersBanner';
import type { PaletteTransport } from './runtime-client';

export interface ContextPermissions {
  contains(p: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
  request(p: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
  remove(p: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
  onChange?(listener: () => void): () => void;
}

const browserPermissions: ContextPermissions = {
  contains: async (p) => browser.permissions.contains(p as never),
  request: (p) => browser.permissions.request(p as never),
  remove: (p) => browser.permissions.remove(p as never),
  onChange: (listener) => {
    const events = [browser?.permissions?.onAdded, browser?.permissions?.onRemoved];
    for (const event of events) event?.addListener(listener);
    return () => {
      for (const event of events) event?.removeListener(listener);
    };
  },
};

const SESSIONS = { permissions: ['sessions'] };
const ALL = { origins: ['<all_urls>'] };
/** Set once this page has seen all-sites access, so that losing it can be said. */
const HAD_ACCESS = 'tagged.hadAllSites';

type Rules = MessageMap['learned.list']['result']['rules'];
type Duplicates = MessageMap['health.duplicates']['result'];
type Links = MessageMap['health.checkLinks']['result'];

function Card({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section className="card bg-base-100 border border-base-300" aria-labelledby={id}>
      <div className="card-body gap-2">
        <h2 id={id} className="card-title text-base">
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

function OtherDevices({ permissions }: { permissions: ContextPermissions }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    permissions
      .contains(SESSIONS)
      .then((v) => alive && setOn(v))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [permissions]);
  return (
    <Card id="settings-devices" title="Tabs from other devices">
      <label className="flex items-center gap-3 cursor-pointer">
        <input
          type="checkbox"
          className="toggle toggle-sm"
          checked={on}
          onChange={(e) => {
            const want = e.target.checked;
            // Straight from the click: a permission request needs the user gesture.
            const asked = want ? permissions.request(SESSIONS) : permissions.remove(SESSIONS);
            void asked.then(
              (ok) => setOn(want ? ok : false),
              () => undefined
            );
          }}
        />
        <span>Show them in the palette (type &gt; and part of a title)</span>
      </label>
      <p className="text-xs opacity-70">
        Chrome will ask for access to your history on signed-in devices. Nothing is stored.
      </p>
    </Card>
  );
}

function LearnedRules({ transport }: { transport: PaletteTransport }) {
  const [rules, setRules] = useState<Rules>([]);
  const load = useCallback(() => {
    void transport
      .send('learned.list', {})
      .then((r) => setRules(r?.rules ?? []))
      .catch(() => undefined);
  }, [transport]);
  useEffect(() => {
    load();
  }, [load]);
  const run = (work: Promise<unknown>) => void work.then(load, load);
  return (
    <Card id="settings-learned" title="Learned rules">
      {rules.length === 0 ? (
        <p className="text-sm opacity-70">None yet. Tagged asks before it learns anything.</p>
      ) : null}
      {rules.map((r) => (
        <form
          key={r.id}
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const replacement = String(data.get('replacement') ?? '').trim();
            run(
              transport.send('learned.edit', {
                id: r.id,
                value: String(data.get('value') ?? ''),
                ...(replacement ? { replacement } : {}),
              })
            );
          }}
        >
          <span className="text-sm grow">{ruleText(r)}</span>
          {r.status === 'accepted' ? (
            <>
              <input
                name="value"
                aria-label={r.kind === 'group' ? 'Group name' : 'Tag to stop suggesting'}
                defaultValue={r.value}
                className="input input-xs input-bordered w-28"
              />
              {r.kind === 'tag' ? (
                <input
                  name="replacement"
                  aria-label="Tag to suggest instead"
                  defaultValue={r.replacement ?? ''}
                  className="input input-xs input-bordered w-28"
                />
              ) : null}
              <button type="submit" className="btn btn-xs">
                Save
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-xs btn-primary"
              onClick={() => run(transport.send('learned.answer', { id: r.id, yes: true }))}
            >
              Add rule
            </button>
          )}
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() => run(transport.send('learned.delete', { id: r.id }))}
          >
            Delete
          </button>
        </form>
      ))}
    </Card>
  );
}

function ArchiveHealth({
  transport,
  permissions,
}: {
  transport: PaletteTransport;
  permissions: ContextPermissions;
}) {
  const [dups, setDups] = useState<Duplicates>();
  const [links, setLinks] = useState<Links>();
  const [dead, setDead] = useState<Links['dead']>([]);
  const [notChecked, setNotChecked] = useState<Links['notChecked']>([]);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [access, setAccess] = useState(false);

  const load = useCallback(() => {
    void transport
      .send('health.duplicates', {})
      .then((r) => r?.groups && setDups(r))
      .catch(() => undefined);
  }, [transport]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void permissions
        .contains(ALL)
        .then((v) => alive && setAccess(v))
        .catch(() => undefined);
    read();
    const off = permissions.onChange?.(read);
    return () => {
      alive = false;
      off?.();
    };
  }, [permissions]);
  useEffect(() => {
    if (access) localStorage.setItem(HAD_ACCESS, '1');
  }, [access]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch {
      setStatus('That did not work.');
    }
    setBusy(false);
  };

  return (
    <Card id="settings-health" title="Archive health">
      <h3 className="text-sm font-semibold">Duplicate saved pages</h3>
      {dups && dups.groups.length === 0 ? <p className="text-sm">No duplicates.</p> : null}
      {dups?.groups.slice(0, 20).map((g) => (
        <div key={g[0]?.key} className="flex items-center gap-2 text-sm">
          <span className="grow truncate">
            {g[0]?.title} ({g.length} copies: {g.map((p) => p.url).join(', ')})
          </span>
          <button
            type="button"
            className="btn btn-xs"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await transport.send('health.merge', { keys: g.map((p) => p.key) });
                setStatus(r.summary);
                load();
              })
            }
          >
            Merge
          </button>
        </div>
      ))}
      {dups?.undo ? (
        <button
          type="button"
          className="btn btn-xs btn-ghost w-fit"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const id = dups.undo?.id as string;
              setStatus((await transport.send('health.mergeUndo', { id })).summary);
              load();
            })
          }
        >
          Undo last merge
        </button>
      ) : null}
      <h3 className="text-sm font-semibold">Dead links</h3>
      <p className="text-xs opacity-70">
        Asks each saved site whether the page is still there, without cookies. Private sites and
        local addresses are never visited. Links that look like they would act when opened (a
        sign-out, unsubscribe, confirm or delete link, or one carrying a token) are not checked.
        Nothing is deleted.
      </p>
      {!access && localStorage.getItem(HAD_ACCESS) ? (
        <p role="alert" className="text-sm text-warning">
          Needs access again: access to all sites was removed.
        </p>
      ) : null}
      <button
        type="button"
        className="btn btn-xs w-fit"
        disabled={busy}
        onClick={() => {
          if (!access) {
            void permissions.request(ALL).then(setAccess, () => undefined);
            return;
          }
          void run(async () => {
            const offset = links?.next ?? 0;
            if (offset === 0) {
              setDead([]);
              setNotChecked([]);
            }
            setChecking(true);
            const r = await transport
              .send('health.checkLinks', { offset })
              .finally(() => setChecking(false));
            setLinks(r);
            setDead((old) => [...old, ...r.dead]);
            setNotChecked((old) => [...old, ...r.notChecked]);
            if (r.status === 'no-access') setAccess(false);
          });
        }}
      >
        {!access
          ? 'Allow access to all sites'
          : links?.next
            ? 'Check the next ones'
            : 'Check links'}
      </button>
      {checking ? (
        <button
          type="button"
          className="btn btn-xs w-fit"
          onClick={() => void transport.send('health.cancelLinks', {}).catch(() => undefined)}
        >
          Cancel
        </button>
      ) : null}
      {links ? (
        <p className="text-sm">
          {links.status === 'offline' ? 'You are offline. ' : ''}
          {links.status === 'cancelled' ? 'Cancelled. ' : ''}
          Looked at {links.next ?? links.total} of {links.total}: {dead.length} dead,{' '}
          {links.unknown} unknown in the last batch.
        </p>
      ) : null}
      <ul className="text-sm">
        {dead.map((d) => (
          <li key={d.url}>
            <a className="link" href={d.url} target="_blank" rel="noreferrer">
              {d.title}
            </a>
          </li>
        ))}
      </ul>
      {notChecked.length > 0 ? (
        <details className="text-sm">
          <summary>{notChecked.length} not checked</summary>
          <ul>
            {notChecked.map((d) => (
              <li key={d.url} className="truncate">
                {d.title} ({d.url})
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <output aria-live="polite" className="text-sm min-h-5 block">
        {status}
      </output>
    </Card>
  );
}

/** Settings: tabs from other devices, learned rules and archive health. */
export function ContextCard({
  transport,
  permissions = browserPermissions,
}: {
  transport: PaletteTransport;
  permissions?: ContextPermissions;
}) {
  return (
    <>
      <OtherDevices permissions={permissions} />
      <LearnedRules transport={transport} />
      <ArchiveHealth transport={transport} permissions={permissions} />
    </>
  );
}
