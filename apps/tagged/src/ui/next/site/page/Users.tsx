import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProfileView } from '../../../../background/messages';
import { whereText } from '../../../../domain/dev/where';
import { Button, LinkButton, pressOnce } from '../../parts';
import { many, Waiting } from '../../Screen';
import { useLoad } from '../../use-rpc';
import type { SiteTools } from '../rule';
import { type Draft, UserForm, type UserInput } from './UserForm';
import { accessFor, accessOf, askFor, releaseSite } from './user-access';

/** `localhost:3000` or, for any port, `localhost`. */
const hostOfUser = (u: ProfileView) => {
  const { hostname } = new URL(u.pattern.replace(/\*/g, ''));
  return u.port === undefined ? hostname : `${hostname}:${u.port}`;
};
const covers = (u: ProfileView, host: string) => {
  const at = hostOfUser(u);
  return at === host || (u.port === undefined && host.replace(/:\d+$/, '') === at);
};

/** Test users: sets of stored values, such as a sign-in, to switch between (`tags-sr2t`). */
export const Users: SiteTools['Users'] = ({
  transport,
  perms,
  host,
  origin,
  full,
  fromStored,
  bar,
  onOpenFull,
  onOpened,
}) => {
  const { value, failed, load } = useLoad(transport, 'users.list', ['settings'], {});
  const [hosts, setHosts] = useState<readonly string[]>([host]);
  const [form, setForm] = useState<Draft>();
  const [blocked, setBlocked] = useState<ReadonlySet<string>>(new Set());
  const [seen, setSeen] = useState<Record<string, readonly string[]>>({});
  /** Access asked for to read a page, until something is saved with it. */
  const loan = useRef<ReturnType<typeof askFor>>(undefined);
  const users = value?.users;

  // The site's other addresses count as the same site.
  useEffect(() => {
    let alive = true;
    if (host) {
      transport.send('paths.list', { host }).then(
        (r) => alive && setHosts([host, r.site, ...r.addresses.map((a) => new URL(a.origin).host)]),
        () => undefined
      );
    }
    return () => {
      alive = false;
    };
  }, [transport, host]);

  const check = useCallback(async () => {
    const no = await Promise.all(
      (users ?? []).map(async (u) =>
        (await perms.contains(accessOf(u)).catch(() => false)) ? '' : u.id
      )
    );
    setBlocked(new Set(no.filter(Boolean)));
  }, [users, perms]);
  useEffect(() => {
    void check();
    return perms.onChange(() => void check());
  }, [check, perms]);

  // Values shown are put away when nobody is looking.
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && setSeen({});
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);

  const close = () => {
    setForm(undefined);
    void loan.current?.giveBack().catch(() => undefined);
    loan.current = undefined;
  };

  // “Save as a test user” in Stored data: the press there counts as the one here.
  const readFirst = useRef(fromStored);
  const readNowRef = useRef<() => void>(undefined);
  const isReady = users !== undefined;
  useEffect(() => {
    if (!isReady || !readFirst.current) return;
    readFirst.current = false;
    readNowRef.current?.();
  }, [isReady]);

  if (!users) return <Waiting failed={failed} load={load} />;

  const save = async (input: UserInput): Promise<string> => {
    const before = form?.user;
    const ask = askFor(
      perms,
      transport,
      accessFor(input.pattern, (input.cookies?.length ?? 0) > 0)
    );
    // Not after the answer: in the toolbar popup, Chrome's question closes this page.
    const r = await transport.send('dev.profiles.save', input).catch(() => undefined);
    if (!r || r.error) {
      void ask.giveBack().catch(() => undefined);
      return r?.error ?? 'That could not be saved.';
    }
    const given = await ask.given;
    setForm(undefined);
    void loan.current?.giveBack().catch(() => undefined);
    loan.current = undefined;
    if (before && before.pattern !== input.pattern) {
      await releaseSite(perms, transport, before.pattern).catch(() => undefined);
    }
    bar.setSaid({
      text: given
        ? `Saved “${input.name}”.`
        : `Saved “${input.name}”. It cannot be used until you allow access to its address.`,
    });
    await load();
    await check();
    return '';
  };

  if (form) return <UserForm draft={form} onSave={save} onBack={close} />;

  const readNow = () => {
    const ask = askFor(perms, transport, accessFor(`${origin}/*`.replace(/:\d+\/\*$/, '/*'), true));
    void bar.run(async () => {
      const r = (await ask.given)
        ? await transport.send('users.readNow', { origin }).catch(async (e) => {
            await ask.giveBack();
            throw e;
          })
        : { problem: 'Access was not allowed. Nothing was read.' };
      if (!('left' in r) || r.problem) {
        await ask.giveBack();
        return r.problem;
      }
      loan.current = ask;
      setForm({ where: host, now: r });
      return undefined;
    }, 'That page could not be read.');
  };

  readNowRef.current = readNow;

  const allow = (u: ProfileView) => {
    const asked = perms.request(accessOf(u));
    void bar.run(async () => {
      const yes = await asked;
      await check();
      return yes ? `${u.name} can be used now.` : 'Access was not allowed.';
    });
  };
  const act = (u: ProfileView) =>
    void bar.run(async () => {
      const r = await transport.send('users.use', { id: u.id });
      if (r.used) onOpened();
      return r.summary;
    });
  const show = (u: ProfileView) => {
    if (seen[u.id]) return setSeen(({ [u.id]: _, ...rest }) => rest);
    void bar.run(async () => {
      const read = async (kind: 'localStorage' | 'cookie', key: string) =>
        `${key} = ${(await transport.send('dev.profiles.reveal', { id: u.id, kind, key })).value}`;
      const values = await Promise.all([
        ...u.localStorage.map((k) => read('localStorage', k)),
        ...u.cookies.map((c) => read('cookie', c.name)),
      ]);
      if (document.visibilityState !== 'hidden') setSeen((all) => ({ ...all, [u.id]: values }));
      return undefined;
    }, 'Those values could not be read.');
  };
  const drop = (u: ProfileView) =>
    void bar.run(async () => {
      await transport.send('dev.profiles.delete', { id: u.id });
      await releaseSite(perms, transport, u.pattern).catch(() => undefined);
      await load();
      return {
        text: `Deleted “${u.name}”.`,
        undo: async () => {
          const { entries } = await transport.send('history.list', { limit: 20 });
          const step = entries.find(
            (s) =>
              s.kind === 'dev.profile' && s.status === 'done' && s.label.includes(`"${u.name}"`)
          );
          const r = step && (await transport.send('history.undo', { id: step.id }));
          await load();
          return r?.ok ? 'Undone.' : 'That could not be undone.';
        },
      };
    });

  const card = (u: ProfileView) => {
    const names = [...u.localStorage, ...u.cookies.map((c) => c.name)];
    return (
      <section className="section" data-part="section" aria-label={u.name} key={u.id}>
        <header>
          <h3 style={{ fontSize: 15 }}>{u.name}</h3>
          <span className="badge">{u.auto ? 'Applies by itself' : 'When you choose'}</span>
          <span className="line small right">
            {blocked.has(u.id) ? (
              <Button aria-label={`Allow access for ${u.name}`} onClick={() => allow(u)}>
                Allow access
              </Button>
            ) : (
              <Button aria-label={`Use ${u.name} now`} disabled={bar.busy} onClick={() => act(u)}>
                Use now
              </Button>
            )}
            {full && names.length ? (
              <LinkButton onClick={() => show(u)}>
                {seen[u.id] ? 'Hide values' : 'Show values'}
              </LinkButton>
            ) : null}
            <LinkButton
              aria-label={`Edit ${u.name}`}
              onClick={() => setForm({ user: u, where: '' })}
            >
              Edit
            </LinkButton>
            <LinkButton danger aria-label={`Delete ${u.name}`} {...pressOnce(() => drop(u))}>
              Delete
            </LinkButton>
          </span>
        </header>
        {u.about ? <p className="soft small">{u.about}</p> : null}
        <p>
          <code dir="ltr">{whereText(u)}</code>
        </p>
        <div className="under">
          {names.length ? null : <span className="soft small">No values yet</span>}
          {(seen[u.id] ?? names).map((text) =>
            seen[u.id] ? (
              <code key={text} dir="ltr" className="badge">
                {text}
              </code>
            ) : (
              <span key={text} dir="ltr" className="badge">
                {text}
              </span>
            )
          )}
        </div>
      </section>
    );
  };
  const here = users.filter((u) => hosts.some((h) => covers(u, h)));
  const others = users.filter((u) => !here.includes(u));

  return (
    <>
      <div className="line">
        <p>
          A test user is a set of stored values, such as a sign-in. Switch between them in a click.
        </p>
        <span className="right" />
        <Button variant="go" onClick={() => setForm({ where: host })}>
          New test user
        </Button>
      </div>
      {host ? (
        <div className="line">
          {here.length ? null : <span className="soft">No test users for {host} yet.</span>}
          {full ? (
            <Button disabled={bar.busy} onClick={readNow}>
              Save what is stored now as one
            </Button>
          ) : (
            <Button onClick={() => void onOpenFull('test-users').catch(() => undefined)}>
              Save what is stored now, in the full page
            </Button>
          )}
        </div>
      ) : null}
      {here.map(card)}
      {others.length ? (
        <details className="more" open={!host}>
          <summary>{many(others.length, 'test user')} of other sites</summary>
          {others.map(card)}
        </details>
      ) : null}
    </>
  );
};
