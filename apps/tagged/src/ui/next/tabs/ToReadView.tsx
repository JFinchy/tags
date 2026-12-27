import { Fragment, type ReactNode, useState } from 'react';
import type { TabListItem } from '../../../domain/tabs/list';
import { Button } from '../parts';
import { isReadingStale, readingMinutes } from './helpers';

export interface ToReadViewProps {
  items: readonly TabListItem[];
  now: number;
  renderRow: (item: TabListItem, idx: number) => ReactNode;
  onMarkRead: (item: TabListItem) => void;
  onKeep: (item: TabListItem) => void;
  onLetGo: (item: TabListItem) => void;
  onOpenAddLinks: () => void;
}

/**
 * To read view (`tags-hnf9`): one "Read next" pick, duration groups (with unknown length in its
 * own group — never a made-up number), and "Still want these?" after 30 days unread.
 */
export function ToReadView({
  items,
  now,
  renderRow,
  onMarkRead,
  onKeep,
  onLetGo,
  onOpenAddLinks,
}: ToReadViewProps) {
  const [skippedIds, setSkippedIds] = useState<string[]>([]);

  const stale = items.filter((it) => isReadingStale(it, now));
  const live = items.filter((it) => !isReadingStale(it, now));

  const sortedLive = [...live].sort((a, b) => {
    const ma = readingMinutes(a) ?? Number.MAX_SAFE_INTEGER;
    const mb = readingMinutes(b) ?? Number.MAX_SAFE_INTEGER;
    return ma - mb;
  });

  const candidates = sortedLive.filter((it) => !skippedIds.includes(it.id));
  const nextPick = candidates[0] ?? sortedLive[0];
  const rest = sortedLive.filter((it) => it !== nextPick);

  const under5 = rest.filter((it) => {
    const m = readingMinutes(it);
    return m !== undefined && m < 5;
  });
  const fiveTo15 = rest.filter((it) => {
    const m = readingMinutes(it);
    return m !== undefined && m >= 5 && m <= 15;
  });
  const longer = rest.filter((it) => {
    const m = readingMinutes(it);
    return m !== undefined && m > 15;
  });
  const unknown = rest.filter((it) => readingMinutes(it) === undefined);

  const indexOf = (it: TabListItem) => items.indexOf(it);
  const totalMins = items.reduce((sum, it) => sum + (readingMinutes(it) ?? 0), 0);

  return (
    <div className="read-group">
      {items.length > 0 && totalMins > 0 ? (
        <div className="list-head">
          <span className="soft">{totalMins} minutes in all</span>
          <button type="button" className="link" data-part="link" onClick={onOpenAddLinks}>
            Add links
          </button>
        </div>
      ) : null}

      {nextPick ? (
        <section aria-label="Read next">
          <h3 className="win" data-part="group-head">
            Read next
          </h3>
          <ul>{renderRow(nextPick, indexOf(nextPick))}</ul>
          <div className="tabs-form-row" style={{ padding: '4px 8px 8px' }}>
            <Button onClick={() => onMarkRead(nextPick)}>Mark as read</Button>
            {sortedLive.length > 1 ? (
              <Button
                onClick={() =>
                  setSkippedIds((prev) =>
                    prev.length + 1 >= sortedLive.length ? [] : [...prev, nextPick.id]
                  )
                }
              >
                Something else
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {[
        ['Under 5 minutes', under5] as const,
        ['5 to 15 minutes', fiveTo15] as const,
        ['Longer', longer] as const,
        ['Unknown length', unknown] as const,
      ]
        .filter(([, group]) => group.length > 0)
        .map(([title, group]) => (
          <section key={title} aria-label={title}>
            <h3 className="win" data-part="group-head">
              {title} <span className="soft small">{group.length}</span>
            </h3>
            <ul>{group.map((it) => renderRow(it, indexOf(it)))}</ul>
          </section>
        ))}

      {stale.length > 0 ? (
        <section aria-label="Still want these?">
          <h3 className="win" data-part="group-head">
            Still want these? <span className="soft small">Unread for over a month</span>
          </h3>
          <ul>
            {stale.map((it) => (
              <Fragment key={it.id}>
                {renderRow(it, indexOf(it))}
                <li
                  className="tabs-form-row"
                  style={{ padding: '2px 8px 8px 38px', listStyle: 'none' }}
                >
                  <Button onClick={() => onKeep(it)}>Keep</Button>
                  <Button onClick={() => onLetGo(it)}>Let go</Button>
                </li>
              </Fragment>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
