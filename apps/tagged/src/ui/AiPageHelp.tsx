import { useEffect, useRef, useState } from 'react';
import type { PopoverTagTarget } from '../background/messages';
import type { SummaryState, TagSuggestions } from '../domain/ai/service';
import { tagKey } from '../domain/tags/names';
import { problemText, sourceText } from './ai-problem';
import type { PaletteTransport } from './runtime-client';

const usable = (r: TagSuggestions | undefined): r is TagSuggestions => Array.isArray(r?.tags);

/**
 * In the tag editor: tag suggestions and the page summary. A suggestion is added only by clicking
 * it, and model text is rendered as plain text.
 */
export function AiPageHelp({
  page,
  transport,
  busy,
  onAdd,
}: {
  page: PopoverTagTarget;
  transport: PaletteTransport;
  busy: boolean;
  onAdd(name: string): Promise<void>;
}) {
  const [similar, setSimilar] = useState<string[]>([]);
  const [model, setModel] = useState<TagSuggestions>();
  const [summary, setSummary] = useState<SummaryState>();
  const [summarising, setSummarising] = useState(false);
  const alive = useRef(true);
  const summaryId = useRef('');

  useEffect(() => {
    alive.current = true;
    const id = crypto.randomUUID();
    const args = { url: page.url, title: page.title };
    const quiet = () => undefined;
    void transport.send('ai.suggestTags', { ...args, kind: 'similar' }).then((r) => {
      if (alive.current && usable(r)) setSimilar(r.tags);
    }, quiet);
    void transport.send('ai.suggestTags', { ...args, kind: 'model', requestId: id }).then((r) => {
      if (alive.current && usable(r)) setModel(r);
    }, quiet);
    void transport.send('ai.summary', { url: page.url }).then((r) => {
      if (alive.current && r?.available) setSummary(r);
    }, quiet);
    return () => {
      alive.current = false;
      for (const requestId of [id, summaryId.current]) {
        if (requestId) void transport.send('ai.cancel', { requestId })?.catch(quiet);
      }
    };
  }, [transport, page.url, page.title]);

  const own = new Set(page.tagNames.map(tagKey));
  const offered = (names: string[], seen: Set<string>) =>
    names.filter((n) => !seen.has(tagKey(n)) && seen.add(tagKey(n)));
  const seen = new Set(own);
  const groups = [
    { label: 'From similar pages', by: sourceText(), names: offered(similar, seen) },
    {
      label: 'From a model',
      by: sourceText(model?.source, model?.model),
      names: offered(model?.tags ?? [], seen),
    },
  ];

  const summarise = () => {
    setSummarising(true);
    summaryId.current = crypto.randomUUID();
    void transport
      .send('ai.summarise', { url: page.url, requestId: summaryId.current })
      .then(
        (r) => {
          if (alive.current) setSummary(r);
        },
        () => undefined
      )
      .finally(() => {
        if (alive.current) setSummarising(false);
      });
  };

  const problem = summary?.problem ?? model?.problem;

  return (
    <>
      {groups.map((group) =>
        group.names.length === 0 ? null : (
          <fieldset key={group.label} className="tagged-editor-site-tags" aria-label={group.label}>
            <span className="tagged-muted">{group.by}</span>
            {group.names.map((name) => (
              <button
                key={name}
                type="button"
                className="tg tg-grey"
                disabled={busy}
                onClick={() => void onAdd(name)}
              >
                #{name}
              </button>
            ))}
          </fieldset>
        )
      )}
      {summary?.text ? (
        <>
          <p className="tagged-muted" data-testid="page-summary">
            {summary.text}
          </p>
          <p className="tagged-muted">{sourceText(summary.source, summary.model)}</p>
        </>
      ) : null}
      {summary?.available && !summary.text ? (
        <button type="button" className="btn btn-xs" disabled={summarising} onClick={summarise}>
          {summarising ? 'Summarising…' : summary.stale ? 'Summarise again' : 'Summarise this page'}
        </button>
      ) : null}
      {problem && problem !== 'cancelled' && problem !== 'off' ? (
        <p className="tagged-muted">{problemText(problem)}</p>
      ) : null}
    </>
  );
}
