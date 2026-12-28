import { useEffect, useMemo, useState } from 'react';
import type { MessageMap } from '../../../../background/messages';
import { hostAccess } from '../../../../domain/stored/access';
import { onLiveChange } from '../../live';
import { Button, LinkButton, pressOnce } from '../../parts';
import { hostOf, many, Screen, Waiting } from '../../Screen';
import { undoStep } from '../../settings/kit';
import { type Said, useLoad } from '../../use-rpc';
import type { SiteTools } from '../rule';
import { StoredForm } from './StoredForm';
import { aboutCookie, idOf, isBroken, KINDS, refOf, type StoredItem } from './stored-item';

type Listed = MessageMap['stored.list']['result'];
type Read = Extract<Listed, { status: 'ok' }>;
type To = MessageMap['stored.change']['args']['to'];

/** The most rows drawn, and letters of one value: finding narrows it down, copying has it all. */
const MOST = 500;
const LETTERS = 2_000;
const NONE: ReadonlySet<string> = new Set();

const sizeOf = (value: string) =>
  value.length < 1_000_000
    ? `${Math.round(value.length / 1_000)},000 characters`
    : `${(value.length / 1_000_000).toFixed(1)} million characters`;

/** What one website has stored in this browser (`tags-4mpm`, `tags-92i9`). The full page only. */
export const Stored: SiteTools['Stored'] = ({ transport, perms, origin, bar, onSaveAsUser }) => {
  const { value, failed, load } = useLoad(transport, 'stored.list', [], { origin });
  const [find, setFind] = useState('');
  const [seen, setSeen] = useState(NONE);
  const [clearing, setClearing] = useState(false);
  const [form, setForm] = useState<{ item?: StoredItem; tabId: number; cookies: boolean }>();
  const host = hostOf(origin);
  const ready = value?.status === 'ok';

  // What is stored changes without a word: read it again when the person comes back. Values shown
  // are put away when nobody is looking.
  useEffect(() => {
    const again = () => void load();
    const hide = () => document.visibilityState === 'hidden' && setSeen(NONE);
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', hide);
    const off = perms.onChange(again);
    return () => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', hide);
      off();
    };
  }, [load, perms]);
  // Until there is a page to read, one may be opened at any time.
  useEffect(() => (ready ? undefined : onLiveChange(['tabs'], () => void load())), [ready, load]);

  const items = ready ? value.items : undefined;
  const broken = useMemo(
    () => new Set(items?.filter((i) => isBroken(i.value)).map(idOf) ?? []),
    [items]
  );

  if (!value) return <Waiting failed={failed} load={load} />;

  const ask = (permissions: string[]) =>
    perms.request({ origins: [hostAccess(origin)], permissions });
  const allow = () => {
    // The prompt is this click: nothing is awaited before it.
    const asked = ask(['cookies']);
    void bar.run(async () => {
      const yes = await asked;
      await load();
      return yes ? undefined : 'Access was not allowed. Nothing was read.';
    });
  };

  /** Makes one change. Answers what to say, or what is `wrong`. */
  const change = async (
    tabId: number,
    said: string,
    from?: StoredItem,
    to?: To
  ): Promise<Said & { wrong?: true }> => {
    const r: MessageMap['stored.change']['result'] = await transport
      .send('stored.change', {
        origin,
        tabId,
        ...(from ? { from: refOf(from) } : {}),
        ...(to ? { to } : {}),
      })
      .catch(() => ({ done: false, problem: 'Tagged did not answer. Look again first.' }));
    await load();
    if (!r.done) return { text: r.problem ?? 'That did not work.', wrong: true };
    const step = undoStep(transport, r.step);
    const undo = async () => {
      const text = await (step as () => Promise<Said | string>)();
      await load();
      return text;
    };
    return { text: r.problem ?? said, ...(step ? { undo } : {}) };
  };

  // The page may go away while something is typed: that stays. Without access it does not.
  if (form && value.status !== 'access' && value.status !== 'private') {
    return (
      <StoredForm
        item={form.item}
        cookies={form.cookies}
        onBack={() => setForm(undefined)}
        onSave={async (to) => {
          const { wrong, ...said } = await change(form.tabId, `Saved ${to.key}.`, form.item, to);
          if (wrong) return said.text;
          setForm(undefined);
          bar.setSaid(said);
          return '';
        }}
      />
    );
  }
  if (value.status !== 'ok') {
    return <Why value={value} host={host} onAllow={allow} busy={bar.busy} />;
  }

  const act = (said: string, from: StoredItem, to?: To) =>
    void bar.run(() => change(value.tabId, said, from, to));
  const edit = (item?: StoredItem) =>
    setForm({ ...(item ? { item } : {}), tabId: value.tabId, cookies: value.cookies });

  if (clearing) {
    return (
      <ClearAll
        host={host}
        busy={bar.busy}
        onBack={() => setClearing(false)}
        onClear={() => {
          const asked = perms.request({ permissions: ['browsingData'] });
          void bar.run(async () => {
            setClearing(false);
            if (!(await asked)) return 'Access was not allowed. Nothing was cleared.';
            const r = await transport.send('stored.clear', { origin, confirm: true });
            await load();
            const n = r.cleared === undefined ? '' : cleared(r.cleared, host);
            return [n, r.problem].filter(Boolean).join(' ');
          });
        }}
      />
    );
  }
  const wanted = find.trim().toLowerCase();
  const found = value.items.filter((i) => `${i.key} ${i.value}`.toLowerCase().includes(wanted));
  const flip = (id: string) => {
    const next = new Set(seen);
    if (!next.delete(id)) next.add(id);
    setSeen(next);
  };
  return (
    <>
      <div className="line stored-head">
        <p>
          What <b>{host}</b> has stored in this browser
        </p>
        <input
          className="text right"
          data-part="input"
          style={{ width: 200 }}
          aria-label="Find a key or value"
          placeholder="Find a key or value"
          autoComplete="off"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <Button onClick={onSaveAsUser}>Save as a test user</Button>
        <Button variant="bad" onClick={() => setClearing(true)}>
          Clear all
        </Button>
        <Button variant="go" onClick={() => edit()}>
          Add item
        </Button>
      </div>
      <table className="stored">
        <thead>
          <tr>
            <th>Type</th>
            <th>Key</th>
            <th>Value</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {found.slice(0, MOST).map((item) => {
            const id = idOf(item);
            return (
              <Row
                key={id}
                item={item}
                shown={seen.has(id)}
                broken={broken.has(id)}
                busy={bar.busy}
                onShow={() => flip(id)}
                onFlip={(to) =>
                  act(`${item.key} is now ${to}.`, item, {
                    type: item.type,
                    key: item.key,
                    value: to,
                  })
                }
                onCopy={() =>
                  void bar.run(async () => {
                    await navigator.clipboard.writeText(item.value);
                    return 'Copied the value.';
                  }, 'That could not be copied.')
                }
                onEdit={() => edit(item)}
                onDelete={() => act(`Deleted ${item.key}.`, item)}
              />
            );
          })}
        </tbody>
      </table>
      {found.length ? null : <p className="empty soft">Nothing here.</p>}
      <Notes value={value} more={found.length - MOST} onAllow={allow} />
    </>
  );
};

const cleared = (n: number, host: string) =>
  `Cleared ${many(n, 'stored item')} from ${host}. Its cookies stay. This cannot be undone.`;

function Row({
  item,
  shown,
  broken,
  busy,
  onShow,
  onFlip,
  onCopy,
  onEdit,
  onDelete,
}: {
  item: StoredItem;
  shown: boolean;
  broken: boolean;
  busy: boolean;
  onShow: () => void;
  onFlip: (to: 'true' | 'false') => void;
  onCopy: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { type, key, value } = item;
  const about = aboutCookie(item);
  const name = [key || 'the item without a key', about].filter(Boolean).join(', ');
  return (
    <tr>
      <td>
        <span className="kind" data-part="tag">
          {KINDS[type]}
        </span>
      </td>
      <td>
        <code dir="ltr">{key}</code>
        {about ? <small className="soft">{about}</small> : null}
      </td>
      <td>
        {shown ? <code dir="ltr">{value.slice(0, LETTERS)}</code> : null}
        <LinkButton aria-label={`${shown ? 'Hide' : 'Show'} the value of ${name}`} onClick={onShow}>
          {shown ? 'Hide' : 'Show'}
        </LinkButton>
        {value.length > LETTERS ? (
          <small className="soft">
            {sizeOf(value)}
            {shown ? '. This is the start; Copy has all of it' : ''}
          </small>
        ) : null}
        {broken ? <small className="soft">Broken JSON</small> : null}
      </td>
      <td className="small">
        {value === 'true' || value === 'false' ? (
          <LinkButton
            of={name}
            disabled={busy}
            onClick={() => onFlip(value === 'true' ? 'false' : 'true')}
          >
            {value === 'true' ? 'Turn off' : 'Turn on'}
          </LinkButton>
        ) : null}
        <LinkButton of={name} onClick={onCopy}>
          Copy
        </LinkButton>
        <LinkButton of={name} onClick={onEdit}>
          Edit
        </LinkButton>
        <LinkButton danger of={name} disabled={busy} {...pressOnce(onDelete)}>
          Delete
        </LinkButton>
      </td>
    </tr>
  );
}

function Notes({ value, more, onAllow }: { value: Read; more: number; onAllow: () => void }) {
  return (
    <>
      {more > 0 ? (
        <p className="soft small">
          {many(more, 'item')} more. Find a key or value to narrow it down.
        </p>
      ) : null}
      {value.pages > 1 ? (
        <p className="soft small">
          {value.pages} pages of this site are open. Each has its own sessionStorage; this is the
          one of “{value.title}”.
        </p>
      ) : null}
      {value.cookies ? null : (
        <p className="soft small">
          Cookies are left out: Tagged has no access to them.{' '}
          <LinkButton onClick={onAllow}>Allow cookies</LinkButton>
        </p>
      )}
    </>
  );
}

/** There is nothing to list, and what to do about it. */
function Why({
  value,
  host,
  busy,
  onAllow,
}: {
  value: Exclude<Listed, Read>;
  host: string;
  busy: boolean;
  onAllow: () => void;
}) {
  if (value.status === 'access') {
    return (
      <div className="empty" data-part="empty">
        <p>
          To see what <b>{host}</b> has stored, Tagged needs access to that one site and to cookies.
          Values stay hidden until you ask for one, and never leave this page.
        </p>
        <Button variant="go" disabled={busy} onClick={onAllow}>
          Allow access to {host}
        </Button>
      </div>
    );
  }
  const text = {
    private: `${host} is private, so Tagged leaves what it has stored alone.`,
    none: `Open a page of ${host} first. What a site has stored can only be read through one of its open pages.`,
    asleep: `The page of ${host} is suspended. Go to it so that it loads, then come back.`,
    silent: `The page of ${host} changed or did not answer. Go to it, then come back.`,
  }[value.status];
  return (
    <p className="empty soft" data-part="empty">
      {text}
    </p>
  );
}

function ClearAll({
  host,
  busy,
  onClear,
  onBack,
}: {
  host: string;
  busy: boolean;
  onClear: () => void;
  onBack: () => void;
}) {
  return (
    <Screen title="Clear stored data?" onBack={onBack}>
      <p>
        This deletes everything <b>{host}</b> has stored in this browser. Cookies stay, so you may
        remain signed in. It cannot be undone.
      </p>
      <div className="line">
        <Button variant="bad" disabled={busy} {...pressOnce(onClear)}>
          Clear it
        </Button>
        <Button onClick={onBack}>Cancel</Button>
      </div>
    </Screen>
  );
}
