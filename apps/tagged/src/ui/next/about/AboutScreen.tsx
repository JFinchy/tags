import { useState } from 'react';
import type { AboutAnswer } from '../../../background/messages.about';
import { byKind } from '../../../domain/about/kinds';
import type { PaletteTransport } from '../../runtime-client';
import { Button, Fav, LinkButton, pressOnce } from '../parts';
import { Line, many, Screen, Waiting } from '../Screen';
import { FAILED, useLoad, useRun } from '../use-rpc';
import './about.css';

type Found = Extract<AboutAnswer, { status: 'ok' }>;
type Done = (text: string, step?: string | undefined) => void;

interface AboutProps {
  transport: PaletteTransport;
  /** The page asked about. Without one, the page Tagged was opened over. */
  url?: string | undefined;
  onBack: () => void;
  onGithub: () => void;
  onOpened: Done;
  /** A workspace was made: show it. */
  onMade: (id: string, ...said: Parameters<Done>) => void;
}

/** Everything that goes with a page, each with its reason (`tags-7e00`). */
export function AboutScreen({ transport, url, onBack, ...rest }: AboutProps) {
  const { value, failed, load } = useLoad(transport, 'about.get', [], url ? { url } : {});
  return (
    <Screen title="Everything about this" onBack={onBack}>
      {!value ? (
        <Waiting failed={failed} load={load} />
      ) : value.status === 'none' ? (
        <p>{value.why}</p>
      ) : (
        <Together transport={transport} found={value} {...rest} />
      )}
    </Screen>
  );
}

function Together({
  transport,
  found,
  onGithub,
  onOpened,
  onMade,
}: Pick<AboutProps, 'transport' | 'onGithub' | 'onOpened' | 'onMade'> & { found: Found }) {
  const { page, items } = found;
  const [on, setOn] = useState(() => items.filter((i) => i.sure).map((i) => i.url));
  const [name, setName] = useState(found.name);
  const { busy, said, run } = useRun();
  const n = on.length;

  const open = () =>
    run(async () => {
      const { summary, step } = await transport.send('about.open', { url: page.url, pages: on });
      onOpened(summary, step);
      return undefined;
    });
  const keep = () =>
    run(async () => {
      const made = await transport.send('about.keep', { url: page.url, name, pages: on });
      if (made.id === undefined) return made.summary;
      onMade(made.id, made.summary, made.step);
      return undefined;
    }, FAILED);

  return (
    <div className="form">
      <div>
        <Line title={page.title} detail={shortUrl(page.url)} site={page.site} url={page.url} />
      </div>
      {found.github ? null : (
        <p className="small">
          Connect <LinkButton onClick={onGithub}>GitHub</LinkButton> to also find what a pull
          request links to: its issue, preview site and decisions.
        </p>
      )}
      {byKind(items).map(([kind, list]) => (
        <div key={kind}>
          <h3 className="soft small kind">{kind}</h3>
          {list.map((item) => (
            <label key={item.url} className="sort pickline">
              <input
                type="checkbox"
                className="cb"
                data-part="checkbox"
                checked={on.includes(item.url)}
                onChange={(e) =>
                  setOn(
                    e.target.checked
                      ? [...on, item.url]
                      : on.filter((picked) => picked !== item.url)
                  )
                }
              />
              <Fav site={item.site} url={item.url} />
              <span className="what">
                <b dir="auto">{item.title}</b>
                <small>
                  {item.why}
                  {item.open ? ', open now' : ''}
                </small>
              </span>
            </label>
          ))}
        </div>
      ))}
      {items.length === 0 ? (
        <p>
          Nothing else goes with this page yet. Give both pages the same tag and they will find each
          other.
        </p>
      ) : (
        <>
          <label>
            Name, if you want to keep them together
            <input
              className="text"
              data-part="input"
              value={name}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="line">
            <Button variant="go" disabled={!n || busy} {...pressOnce(() => void keep())}>
              Make a workspace with {n + 1}
            </Button>
            <Button disabled={!n || busy} {...pressOnce(() => void open())}>
              Just open {many(n, 'page')}
            </Button>
          </div>
          <p role="alert" className={said ? undefined : 'none'}>
            {said?.text}
          </p>
        </>
      )}
    </div>
  );
}

const shortUrl = (url: string) => {
  const { host, pathname } = new URL(url);
  return `${host.replace(/^www\./, '')}${pathname}`;
};
