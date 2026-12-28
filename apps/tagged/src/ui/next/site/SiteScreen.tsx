import { useEffect, useMemo, useRef, useState } from 'react';
import type { MessageMap } from '../../../background/messages';
import { siteOf } from '../../../domain/tags/site';
import type { PaletteTransport } from '../../runtime-client';
import type { PaletteSurface } from '../../TaggedApp';
import { FullPageGate } from '../FullPageGate';
import { LinkButton, Small } from '../parts';
import { chromePerms } from '../perms';
import { hostOf, Line, many, SaidBar, Waiting } from '../Screen';
import { type Loaded, useLoad } from '../use-rpc';
import { PathsPart } from './PathsPart';
import { RulesPart } from './RulesPart';
import { originFrom, partOf, type SiteProps, type SiteTools } from './rule';
import { useRules } from './use-rules';
import './site.css';

type Pages = MessageMap['tabs.list']['result'];
type Page = Pages['open'][number];
export type SiteTab = 'rules' | 'pages' | 'paths' | 'stored' | 'users';

const TABS: ReadonlyArray<readonly [SiteTab, string]> = [
  ['rules', 'Rules'],
  ['pages', 'Pages'],
  ['paths', 'Paths'],
  ['stored', 'Stored data'],
  ['users', 'Test users'],
];

/** The most the worker sends at once. */
const PAGES = 500;
const isWeb = (p: Page) => /^https?:/.test(p.url);

/** The page in front, or the one last looked at when Tagged itself is in front. */
export const pageInFront = (open: readonly Page[]): Page | undefined =>
  open
    .filter(isWeb)
    .sort(
      (a, b) => Number(b.active ?? false) - Number(a.active ?? false) || b.lastUsed - a.lastUsed
    )[0];

/** Coming back to Site shows the part that was last looked at. */
let last: SiteTab = 'rules';

/** Everything about one website (`tags-sq37`). */
export function SiteScreen({
  transport,
  surface,
  perms = chromePerms,
  onOpenFull,
  onOpened,
  start = last,
  loadPages,
}: Partial<Pick<SiteProps, 'perms'>> &
  Omit<SiteProps, 'perms'> & {
    transport: PaletteTransport;
    surface: PaletteSurface;
    /** A page was opened: the dialog can go. */
    onOpened: () => void;
    start?: SiteTab;
    /** Passed by the full page and the popup only. */
    loadPages?: () => Promise<SiteTools>;
  }) {
  const everything = useLoad(transport, 'tabs.list', ['tabs', 'saved'], { savedLimit: PAGES });
  const store = useRules(transport);
  const [tab, setTab] = useState<SiteTab>(start);
  last = tab;
  const [fromStored, setFromStored] = useState(false);
  const [tools, setTools] = useState<SiteTools>();
  useEffect(() => {
    let alive = true;
    if (surface !== 'popover')
      loadPages?.().then(
        (m) => alive && setTools(m),
        () => undefined
      );
    return () => {
      alive = false;
    };
  }, [surface, loadPages]);
  const [chosen, setChosen] = useState<string>();
  const open = everything.value?.open ?? [];
  const front = pageInFront(open);
  // The site must not change under a half-made rule when another tab comes to the front.
  const first = useRef<Page>(undefined);
  first.current ??= front;
  const here = first.current ? hostOf(first.current.url) : '';
  const site = chosen ?? here;

  const sites = useMemo(() => {
    const pages = [...(everything.value?.open ?? []), ...(everything.value?.saved ?? [])];
    const all = new Set(pages.filter(isWeb).map((p) => hostOf(p.url)));
    for (const r of store.value?.rules ?? []) {
      const host = r.pattern.split('/')[0] as string;
      if (!host.includes('*')) all.add(host);
    }
    all.delete(here);
    return [...(here ? [here] : []), ...[...all].sort()];
  }, [everything.value, store.value, here]);
  // Nothing open: start with a site there is something about.
  const fallback = useRef('');
  if (store.value && everything.value) fallback.current ||= sites[0] ?? '';
  const shown = site || fallback.current;

  const pages = useLoad(transport, 'tabs.list', ['tabs', 'saved'], {
    // The search only narrows it down; the exact address is checked below.
    query: siteOf(`https://${shown}/`) ?? shown,
    savedLimit: PAGES,
  });
  const list = [...(pages.value?.open ?? []), ...(pages.value?.saved ?? [])].filter(
    (p) => isWeb(p) && hostOf(p.url) === shown
  );
  const example = [...(first.current ? [first.current] : []), ...list].find(
    (p) => hostOf(p.url) === shown
  );

  const origin = example ? new URL(example.url).origin : (originFrom(shown) ?? '');

  if (!everything.value || !store.value) {
    return (
      <Waiting
        failed={everything.failed || store.failed}
        load={async () => void (await Promise.all([everything.load(), store.load()]))}
      />
    );
  }
  return (
    <section className="panel site" data-part="panel" aria-label="Site">
      <div className="line">
        {sites.length ? (
          <select
            className="sel"
            data-part="select"
            aria-label="Website"
            value={shown}
            onChange={(e) => setChosen(e.target.value)}
          >
            {sites.map((s) => (
              <option key={s} value={s}>
                {s === here ? `${s} (this page)` : s}
              </option>
            ))}
          </select>
        ) : (
          <span className="soft">Open a website to see everything about it here.</span>
        )}
      </div>
      <fieldset className="seg" data-part="segments" aria-label="About this site">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-part="segment"
            aria-pressed={tab === id}
            onClick={() => {
              setTab(id);
              setFromStored(false);
            }}
          >
            {label}
            {id === 'pages' ? ` ${list.length}` : ''}
          </button>
        ))}
      </fieldset>
      {tab === 'stored' ? (
        surface !== 'full-tab' ? (
          <FullPageGate
            spot="stored-data"
            reason="Stored data and test users open in the full page only. This dialog sits on top of other websites, so private values stay out of it."
            onOpenFull={onOpenFull}
          />
        ) : tools && origin ? (
          <tools.Stored
            key={origin}
            transport={transport}
            perms={perms}
            origin={origin}
            bar={store.bar}
            onSaveAsUser={() => {
              setFromStored(true);
              setTab('users');
            }}
          />
        ) : null
      ) : tab === 'users' ? (
        surface === 'popover' ? (
          <FullPageGate
            spot="test-users"
            reason="Test users and what is stored for them stay out of websites."
            onOpenFull={onOpenFull}
          />
        ) : tools ? (
          <tools.Users
            key={shown}
            transport={transport}
            perms={perms}
            host={shown}
            origin={origin}
            full={surface === 'full-tab'}
            fromStored={fromStored}
            bar={store.bar}
            onOpenFull={onOpenFull}
            onOpened={onOpened}
          />
        ) : null
      ) : tab === 'paths' && shown ? (
        <PathsPart
          key={shown}
          host={shown}
          origin={origin}
          front={front && front.url === example?.url ? front.url : undefined}
          transport={transport}
          surface={surface}
          tools={tools}
          bar={store.bar}
          onOpenFull={onOpenFull}
          onOpened={onOpened}
        />
      ) : tab === 'rules' ? (
        <RulesPart
          key={shown}
          store={store}
          site={shown}
          part={partOf(shown, example?.url)}
          origin={origin}
          transport={transport}
          surface={surface}
          tools={tools}
          perms={perms}
          onOpenFull={onOpenFull}
        />
      ) : (
        <PagesPart
          pages={pages}
          list={list}
          site={shown}
          onGo={(p) =>
            void store.bar.run(async () => {
              const target =
                p.tabId === undefined
                  ? ({ kind: 'archive', key: p.key } as const)
                  : ({ kind: 'tab', tabId: p.tabId } as const);
              await transport.send('results.open', { target });
              onOpened();
              return undefined;
            }, 'That page could not be opened.')
          }
        />
      )}
      <SaidBar state={store.bar} />
    </section>
  );
}

function PagesPart({
  pages,
  list,
  site,
  onGo,
}: {
  pages: Loaded<Pages>;
  list: readonly Page[];
  site: string;
  onGo: (page: Page) => void;
}) {
  if (!pages.value) return <Waiting failed={pages.failed} load={pages.load} />;
  return (
    <>
      <p>
        {list.length ? (
          <b>{many(list.length, 'page')}</b>
        ) : (
          <span className="soft">Nothing open or saved from {site}.</span>
        )}
      </p>
      {list.map((p) => (
        <Line
          key={p.id}
          site={site}
          url={p.url}
          title={p.title || p.url}
          detail={[
            p.url.slice(new URL(p.url).origin.length),
            p.open ? 'open' : 'saved',
            ...p.tags.map((t) => `#${t}`),
          ].join(', ')}
        >
          <LinkButton
            aria-label={`${p.open ? 'Go to it:' : 'Open'} ${p.title || p.url}`}
            onClick={() => onGo(p)}
          >
            {p.open ? 'Go to it' : 'Open'}
          </LinkButton>
        </Line>
      ))}
      {pages.value.hasMoreSaved ? (
        <Small>Only the newest {PAGES} saved pages are looked through.</Small>
      ) : null}
    </>
  );
}
