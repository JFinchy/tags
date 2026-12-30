import { useEffect, useRef, useState } from 'react';
import type { TagColor } from '../../../domain/db';
import type { TabListItem } from '../../../domain/tabs/list';
import { problemText, sourceText } from '../../ai-problem';
import type { PaletteTransport } from '../../runtime-client';
import { Icon } from '../icons';
import { Button, Tag } from '../parts';
import { PeekQuotes } from '../quotes/PeekQuotes';
import { PeekTrail } from '../trail/PeekTrail';

interface PeekData {
  title: string;
  url: string;
  site: string;
  private: boolean;
  note?: string;
  description?: string;
  tags: Array<{ name: string; color: TagColor; emoji?: string }>;
  related: Array<{ key: string; url: string; title: string; site: string; open: boolean }>;
  reading?: { status: string; words?: number; progress?: number };
}

interface PeekPanelProps {
  transport: PaletteTransport;
  item: TabListItem | undefined;
  onClose: () => void;
  onOpenRelated?: (url: string, key: string) => void;
  onTrail: () => void;
  onSaid: (text: string, step?: string) => void;
  /** The page itself, in a small window. */
  onSmall?: (() => void) | undefined;
  /** Went to the page: the dialog closes. */
  onOpened: () => void;
}

/**
 * Space-to-peek panel (`tags-zhvf`): note, description/AI summary, tags, and related pages.
 * Text only; omits description and note on private or presented-away pages.
 */
export function PeekPanel({
  transport,
  item,
  onClose,
  onOpenRelated,
  onTrail,
  onSaid,
  onSmall,
  onOpened,
}: PeekPanelProps) {
  const [data, setData] = useState<PeekData | undefined>();
  const [summary, setSummary] = useState<string | undefined>();
  const [summarising, setSummarising] = useState(false);
  /** Something can sum this page up: it has saved text, and there is AI. */
  const [canSum, setCanSum] = useState(false);
  const [wrong, setWrong] = useState('');
  /** Who wrote the summary. */
  const [by, setBy] = useState('');
  const [failed, setFailed] = useState(false);
  const aliveRef = useRef(true);

  const key = item?.key;
  const url = item?.url;
  const tabId = item?.tabId;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    setData(undefined);
    setSummary(undefined);
    setCanSum(false);
    setWrong('');
    setFailed(false);
    if (!key || !url) {
      return;
    }
    let alive = true;
    transport.send('tabs.peek', { key, url, ...(tabId !== undefined ? { tabId } : {}) }).then(
      (res) => {
        if (alive) setData(res);
      },
      () => {
        if (alive) setFailed(true);
      }
    );
    transport.send('ai.summary', { url }).then(
      (res) => {
        if (!alive || !res?.available) return;
        setCanSum(true);
        if (typeof res.text === 'string') {
          setSummary(res.text);
          setBy(sourceText(res.source, res.model));
        }
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport, key, url, tabId]);

  if (!item) return null;

  const summarise = () => {
    if (!url || summarising) return;
    setSummarising(true);
    setWrong('');
    transport
      .send('ai.summarise', { url, requestId: crypto.randomUUID() })
      .then(
        (res) => {
          if (!aliveRef.current) return;
          if (typeof res?.text === 'string') {
            setSummary(res.text);
            setBy(sourceText(res.source, res.model));
          } else setWrong(res?.problem ? problemText(res.problem) : 'It could not be summed up.');
        },
        () => {
          if (aliveRef.current) setWrong('It could not be summed up.');
        }
      )
      .finally(() => {
        if (aliveRef.current) setSummarising(false);
      });
  };

  return (
    <aside className="peek" data-part="peek" aria-label={`Peek: ${item.title}`}>
      <div className="peek-head">
        <div>
          <h3 className="peek-title" dir="auto">
            {data?.title ?? item.title}
          </h3>
          <small className="soft">{item.site}</small>
        </div>
        {onSmall ? (
          <Button className="peek-see" onClick={onSmall}>
            See the page{' '}
            <kbd className="kbd" data-part="kbd">
              ⇧space
            </kbd>
          </Button>
        ) : null}
        <button
          type="button"
          className="icon"
          data-part="icon-button"
          aria-label="Close peek"
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>

      {failed ? (
        <p className="peek-desc">This page could not be loaded (it may have closed).</p>
      ) : data?.private ? (
        <p className="peek-desc">Private page — nothing is saved or shown here.</p>
      ) : (
        <>
          {(data?.note ?? item.note) ? (
            <p className="peek-note" dir="auto">
              {data?.note ?? item.note}
            </p>
          ) : null}

          {summary ? (
            <p className="peek-desc" dir="auto">
              {summary} <small className="soft">{by}.</small>
            </p>
          ) : data?.description ? (
            <p className="peek-desc" dir="auto">
              {data.description}
            </p>
          ) : (
            <p className="peek-desc">No description saved for this page yet.</p>
          )}

          {!summary && canSum ? (
            <div aria-live="polite">
              <Button disabled={summarising} onClick={summarise}>
                {summarising ? 'Summarising…' : 'Summarise'}
              </Button>
              {wrong ? <p className="small">{wrong}</p> : null}
            </div>
          ) : null}

          {data ? (
            <PeekQuotes transport={transport} url={item.url} onSaid={onSaid} onOpened={onOpened} />
          ) : null}

          {data ? (
            <PeekTrail transport={transport} url={item.url} tabId={tabId} onShow={onTrail} />
          ) : null}

          {(data?.tags.length ?? 0) > 0 ? (
            <div className="tags" data-part="row-tags">
              {data?.tags.map((t) => (
                <Tag key={t.name} name={t.name} color={t.color} emoji={t.emoji} size="sm" />
              ))}
            </div>
          ) : null}

          {(data?.related.length ?? 0) > 0 ? (
            <div className="peek-related">
              <span className="soft small">Goes with:</span>
              {data?.related.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => onOpenRelated?.(r.url, r.key)}
                  dir="auto"
                >
                  {r.title} <span className="soft small">{r.site}</span>
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}
    </aside>
  );
}
