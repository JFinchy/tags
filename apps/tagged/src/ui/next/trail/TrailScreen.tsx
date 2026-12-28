import { useEffect } from 'react';
import type { TabListItem } from '../../../domain/tabs/list';
import type { From, TrailRow } from '../../../domain/trail/trail';
import type { PaletteTransport } from '../../runtime-client';
import { Button, pressOnce } from '../parts';
import { Line, many, Part, Screen, Waiting } from '../Screen';
import { useLoad } from '../use-rpc';
import { fromText, recent, whenOpened } from './words';
import './trail.css';

/** The page that was asked about. Without an address: the one Tagged was opened over. */
export type TrailOf = { url?: string; tabId?: number };

const item = (r: TrailRow): TabListItem => ({
  id: r.tabId === undefined ? `saved:${r.key}` : `tab:${r.tabId}`,
  kind: r.state === 'open' ? 'tab' : 'saved',
  ...(r.tabId === undefined ? {} : { tabId: r.tabId }),
  key: r.key,
  url: r.url,
  title: r.title,
  site: r.site,
  open: r.state === 'open',
  tags: r.tags,
  workspaceIds: [],
  lastUsed: 0,
});
const STATE = { open: 'Open', saved: 'Saved', closed: 'Closed' };

function detail(r: TrailRow, from: From, start: From): string {
  if (r.me) return `This page. ${r.depth ? 'From the page above' : fromText(from)}`;
  return r.depth ? `${STATE[r.state]}, ${r.site}` : fromText(start);
}

/** Why a page is open (`tags-te99`): what led here, what it led to, and each time it was opened. */
export function TrailScreen({
  transport,
  of,
  onBack,
  onOpened,
  onSpace,
  onSaveAndClose,
  onPin,
  onProblem,
}: {
  transport: PaletteTransport;
  of: TrailOf;
  onBack: () => void;
  onOpened: () => void;
  onSpace: (pages: TabListItem[]) => void;
  onSaveAndClose: (tabs: TabListItem[]) => Promise<void>;
  onPin: (tabId: number) => Promise<void>;
  onProblem: (text: string) => void;
}) {
  const { value, failed, load } = useLoad(
    transport,
    'trail.get',
    ['tabs', 'saved', 'sites', 'history'],
    of
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      onBack();
    };
    // Before the frame, which would close the whole dialog.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onBack]);

  if (!value) {
    return (
      <Screen title="How you got here" onBack={onBack}>
        {value === null ? (
          <p>This page is not shown right now.</p>
        ) : (
          <Waiting failed={failed} load={load} />
        )}
      </Screen>
    );
  }
  const { rows, from, start, times, now } = value;
  const at = rows.findIndex((r) => r.me);
  const me = rows[at];
  const led = rows.slice(at + 1).filter((r) => r.state === 'open' && !r.pinned);
  const open = (key: string) =>
    transport
      .send('trail.open', { key })
      .then(onOpened, () => onProblem('Could not open that page.'));
  const then = (work: Promise<void>) => void work.then(load);

  return (
    <Screen title="How you got here" onBack={onBack}>
      <ul className="trail-list" aria-label="How you got here">
        {rows.map((r) => (
          <li
            key={r.key}
            className={r.me ? 'trail me' : 'trail'}
            style={{ paddingLeft: Math.min(r.depth, 6) * 20 }}
          >
            <Line title={r.title} site={r.site} url={r.url} detail={detail(r, from, start)}>
              {r.me ? null : (
                <Button of={r.title} onClick={() => void open(r.key)}>
                  Open
                </Button>
              )}
            </Line>
          </li>
        ))}
      </ul>
      {rows.length > 1 ? (
        <div className="line">
          <Button onClick={() => onSpace(rows.map(item))}>Make a workspace of this trail</Button>
          {led.length > 0 ? (
            <Button {...pressOnce(() => then(onSaveAndClose(led.map(item))))}>
              Save and close the {led.length === 1 ? 'tab' : `${led.length} tabs`} it led to
            </Button>
          ) : null}
        </div>
      ) : null}
      <Part
        title="When you opened it"
        {...(times.length ? { aside: many(times.length, 'time') } : {})}
      >
        {times.length ? (
          <ul className="opens">
            {times.map((t) => (
              <li key={t}>{whenOpened(t, now)}</li>
            ))}
          </ul>
        ) : (
          <p className="soft small">Not counted yet. Counting starts when Tagged is installed.</p>
        )}
        {recent(times, now) >= 4 && me?.tabId !== undefined && !me.pinned ? (
          <div className="line come-back">
            <span>You keep coming back to this one.</span>
            <Button {...pressOnce(() => then(onPin(me.tabId as number)))}>Pin it</Button>
          </div>
        ) : null}
      </Part>
      <p className="soft small">
        Kept on this computer: the last 20 times for each page. Private sites are never counted.
      </p>
    </Screen>
  );
}
