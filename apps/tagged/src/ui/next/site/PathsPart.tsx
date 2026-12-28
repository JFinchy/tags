import { useState } from 'react';
import type { FullSpot } from '../../../background/full-spots';
import { linkOf } from '../../../domain/sites/path-links';
import type { PaletteTransport } from '../../runtime-client';
import type { PaletteSurface } from '../../TaggedApp';
import { Button, LinkButton, pressOnce, Tag } from '../parts';
import { hostOf, many, Waiting } from '../Screen';
import { type Said, useLoad, type useRun } from '../use-rpc';
import { PathForm, type PathInput, type SavedPath } from './PathForm';
import type { SiteTools } from './rule';
import { LOOPBACK, originFrom } from './rule';

/** The most pages opened at once; the worker refuses more. */
const MAX_OPEN = 20;
/** What a site itself is called among its addresses. */
const ownName = (host: string) => (LOOPBACK.test(host) ? 'Local' : 'Live');

/** Pages of a site you build, on any of its addresses (`tags-6v8o`). */
export function PathsPart({
  host,
  origin,
  front,
  transport,
  surface,
  bar,
  tools,
  onOpenFull,
  onOpened,
}: {
  host: string;
  /** This host's own address. */
  origin: string;
  /** The page in front, when it is on this site. */
  front?: string;
  transport: PaletteTransport;
  surface: PaletteSurface;
  bar: ReturnType<typeof useRun>;
  /** What changes addresses and link options; the dialog has none. */
  tools?: SiteTools;
  onOpenFull: (spot: FullSpot) => Promise<void>;
  onOpened: () => void;
}) {
  const { value, failed, load } = useLoad(transport, 'paths.list', ['settings'], { host });
  const [base, setBase] = useState(origin);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [form, setForm] = useState<{ path?: SavedPath }>();
  if (!value) return <Waiting failed={failed} load={load} />;

  const { site, paths, users } = value;
  const inDialog = surface === 'popover';
  const main = host === site ? origin : (originFrom(site) as string);
  const addresses = [
    ...(value.addresses.some((a) => a.origin === main)
      ? []
      : [{ id: '', label: ownName(site), origin: main }]),
    ...value.addresses,
  ];
  const at = addresses.find((a) => a.origin === base) ?? addresses[0];
  const on = at?.origin ?? main;
  const picked = paths.filter((p) => chosen.includes(p.id));
  const second = addresses.find((a) => a.origin !== on);
  const act = (work: () => Promise<Said | string | undefined>) =>
    void bar.run(async () => {
      try {
        return await work();
      } finally {
        await load();
      }
    });
  const put = async (path: PathInput) => {
    const r = await transport.send('paths.save', { path }).catch(() => undefined);
    return r ? (r.error ?? '') : 'That could not be saved.';
  };

  if (form) {
    return (
      <PathForm
        editing={form.path}
        site={site}
        base={on}
        users={users}
        UserPick={tools?.UserPick}
        transport={transport}
        onBack={() => setForm(undefined)}
        onSave={async (path) => {
          const wrong = await put(path);
          if (wrong) return wrong;
          setForm(undefined);
          bar.setSaid({ text: `${form.path ? 'Saved' : 'Added'} “${path.name}”.` });
          await load();
          return '';
        }}
      />
    );
  }

  const open = (list: readonly SavedPath[]) =>
    act(async () => {
      const ids = list.map((p) => p.id);
      const { summary } = await transport.send('paths.open', { ids, base: on });
      setChosen([]);
      onOpened();
      return summary;
    });
  const copy = (list: readonly SavedPath[]) =>
    void bar.run(async () => {
      await navigator.clipboard.writeText(list.map((p) => linkOf(p, on)).join('\n'));
      return `Copied ${many(list.length, 'link')}.`;
    }, 'Chrome did not allow copying here.');
  const drop = (p: SavedPath) =>
    act(async () => {
      await transport.send('paths.delete', { id: p.id });
      const { createdAt: _, ...back } = p;
      return {
        text: `Deleted “${p.name}”.`,
        undo: async () => {
          const wrong = await put(back);
          await load();
          return wrong || 'Undone.';
        },
      };
    });
  const compare = () =>
    act(async () => {
      const [one] = picked;
      const page = one ? linkOf({ ...one, origin: undefined }, on) : (front ?? `${on}/`);
      const { summary } = await transport.send('paths.compare', {
        path: page.slice(new URL(page).origin.length),
        first: on,
        second: (second as { origin: string }).origin,
      });
      onOpened();
      return summary;
    });
  const all = picked.length === paths.length;

  return (
    <>
      {addresses.length > 1 ? (
        <div className="line">
          <span>Use</span>
          <fieldset className="seg" data-part="segments" aria-label="Address">
            {addresses.map((a) => (
              <button
                key={a.origin}
                type="button"
                data-part="segment"
                title={a.origin}
                aria-pressed={a.origin === on}
                onClick={() => setBase(a.origin)}
              >
                {a.label}
              </button>
            ))}
          </fieldset>
          {at?.id && front && new URL(front).origin !== on ? (
            <Button
              onClick={() =>
                act(async () => {
                  const r = await transport.send('dev.run', { kind: 'environment', id: at.id });
                  if (r.outcome === 'switched') onOpened();
                  return r.summary;
                })
              }
            >
              Move this page to {at.label}
            </Button>
          ) : null}
          {second ? (
            <Button disabled={bar.busy} onClick={compare}>
              Compare side by side
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="line">
        <span className="right" />
        <Button variant="go" onClick={() => setForm({})}>
          Add path
        </Button>
      </div>
      {paths.length ? (
        <div className="line small" style={{ margin: '5px 0 -4px' }}>
          <b>{many(paths.length, 'path')}</b>
          <LinkButton onClick={() => setChosen(all ? [] : paths.map((p) => p.id))}>
            {all ? 'Clear selection' : 'Select all'}
          </LinkButton>
          {picked.length ? (
            <>
              <Button
                variant="go"
                disabled={bar.busy || picked.length > MAX_OPEN}
                onClick={() => open(picked)}
              >
                Open {picked.length}
              </Button>
              <Button onClick={() => copy(picked)}>Copy links</Button>
              {picked.length > MAX_OPEN ? (
                <span className="soft small">Up to {MAX_OPEN} at once.</span>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <p className="soft">
          Keep the pages you open often here, such as /dashboard, with their link options and test
          user.
        </p>
      )}
      {paths.map((p) => {
        const user = users.find((u) => u.id === p.profileId)?.name;
        const link = linkOf(p, on);
        return (
          <div className="path" key={p.id}>
            <input
              type="checkbox"
              className="cb"
              data-part="checkbox"
              aria-label={`Select ${p.name}`}
              checked={chosen.includes(p.id)}
              onChange={(e) =>
                setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))
              }
            />
            <span className="what">
              <b dir="auto">
                <span className="t">{p.name}</span>
                {user ? <span className="badge">{user}</span> : null}
              </b>
              <code dir="ltr">{link}</code>
              {p.tags.length ? (
                <span className="under">
                  {p.tags.map((t) => (
                    <Tag key={t} name={t} />
                  ))}
                </span>
              ) : null}
            </span>
            <span className="line small">
              <LinkButton aria-label={`Open ${p.name}`} onClick={() => open([p])}>
                Open
              </LinkButton>
              <LinkButton aria-label={`Copy the link of ${p.name}`} onClick={() => copy([p])}>
                Copy
              </LinkButton>
              <LinkButton aria-label={`Edit ${p.name}`} onClick={() => setForm({ path: p })}>
                Edit
              </LinkButton>
              <LinkButton danger aria-label={`Delete ${p.name}`} {...pressOnce(() => drop(p))}>
                Delete
              </LinkButton>
            </span>
          </div>
        );
      })}
      {tools ? (
        <tools.AddressTools
          transport={transport}
          site={site}
          addresses={addresses}
          at={at}
          act={act}
          reload={load}
          onBase={(next) => setBase(next ?? main)}
          onOpened={onOpened}
        />
      ) : inDialog ? (
        <LinkButton onClick={() => void onOpenFull('addresses')}>
          Change addresses and link options in the full page
        </LinkButton>
      ) : null}
    </>
  );
}
