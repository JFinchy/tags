import { useState } from 'react';
import type { PaletteTransport } from '../../../runtime-client';
import { Button, LinkButton, pressOnce } from '../../parts';
import { hostOf, Line } from '../../Screen';
import { type Said, useLoad } from '../../use-rpc';
import { originFrom, type SiteTools } from '../rule';

/** A site's other addresses, and link options for any page. */
export const AddressTools: SiteTools['AddressTools'] = ({
  transport,
  site,
  addresses,
  at,
  act,
  reload,
  onBase,
  onOpened,
}) => {
  const [other, setOther] = useState('');
  const add = () =>
    act(async () => {
      const origin = originFrom(other);
      if (!origin) return 'That address does not look right. Try http://localhost:3000.';
      const label = hostOf(origin);
      if (addresses.some((a) => a.origin === origin)) {
        onBase(origin);
        return `${label} is already an address of this site.`;
      }
      const r = await transport.send('dev.environments.save', { label, origin, site });
      if (r.error) return r.error;
      onBase(origin);
      setOther('');
      return `Added ${label} as another address of ${site}.`;
    });
  const drop = ({ id, label, origin }: { id: string; label: string; origin: string }) =>
    act(async () => {
      await transport.send('dev.environments.delete', { id });
      onBase();
      return {
        text: `${label} is no longer an address of this site.`,
        undo: async () => {
          await transport.send('dev.environments.save', { label, origin, site });
          await reload();
          return 'Undone.';
        },
      };
    });
  return (
    <>
      <form
        className="line"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          className="text short"
          data-part="input"
          aria-label="Another address for this site"
          placeholder="localhost:4000"
          value={other}
          onChange={(e) => setOther(e.target.value)}
        />
        <Button type="submit">Add address</Button>
        {at?.id ? <LinkButton {...pressOnce(() => drop(at))}>Remove {at.label}</LinkButton> : null}
      </form>
      <Presets transport={transport} act={act} onOpened={onOpened} />
    </>
  );
};

/** Link options turned on and off for the page in front, on any site. */
function Presets({
  transport,
  act,
  onOpened,
}: {
  transport: PaletteTransport;
  act: (work: () => Promise<Said | string | undefined>) => void;
  onOpened: () => void;
}) {
  const { value, load } = useLoad(transport, 'dev.list', ['settings'], { filter: '' });
  const [id, setId] = useState<string>();
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const presets = value?.items?.filter((i) => i.kind === 'preset') ?? [];
  const start = (preset?: (typeof presets)[number]) => {
    setId(preset?.id);
    setName(preset?.name ?? '');
    setQuery(preset?.detail ?? '');
  };
  const save = () =>
    act(async () => {
      const params = Object.fromEntries(new URLSearchParams(query.trim().replace(/^\?/, '')));
      const r = await transport.send('dev.presets.save', { ...(id ? { id } : {}), name, params });
      if (r.error) return r.error;
      start();
      await load();
      return `Saved “${name.trim()}”.`;
    });
  return (
    <details className="more">
      <summary>Link options to turn on and off</summary>
      <p className="soft small">
        Adds an option such as ?debug=1 to the page in front, and takes it off again. Also in the
        commands, after !
      </p>
      {presets.map((p) => (
        <Line key={p.id} title={p.name} detail={<code dir="ltr">?{p.detail}</code>}>
          <LinkButton
            aria-label={`Turn ${p.name} on or off`}
            onClick={() =>
              act(async () => {
                const r = await transport.send('dev.run', { kind: 'preset', id: p.id });
                if (r.outcome === 'on' || r.outcome === 'off') onOpened();
                return r.summary;
              })
            }
          >
            On or off
          </LinkButton>
          <LinkButton aria-label={`Edit ${p.name}`} onClick={() => start(p)}>
            Edit
          </LinkButton>
          <LinkButton
            aria-label={`Delete ${p.name}`}
            {...pressOnce(() =>
              act(async () => {
                await transport.send('dev.presets.delete', { id: p.id });
                if (id === p.id) start();
                await load();
                return `Deleted “${p.name}”.`;
              })
            )}
          >
            Delete
          </LinkButton>
        </Line>
      ))}
      <form
        className="line"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input
          className="text short"
          data-part="input"
          aria-label="Name of the link option"
          placeholder="Debug"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="text short"
          data-part="input"
          aria-label="What it adds to the address"
          placeholder="debug=1"
          required
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit">{id ? 'Save changes' : 'Add option'}</Button>
        {id ? <LinkButton onClick={() => start()}>Cancel</LinkButton> : null}
      </form>
    </details>
  );
}
