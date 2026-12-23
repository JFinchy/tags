import { useRef, useState } from 'react';
import type { TidyMode, TidyPlan, TidyResult } from '../domain/ai/tidy';
import { problemText, sourceText } from './ai-problem';
import type { PaletteTransport } from './runtime-client';

type Plan = Extract<TidyPlan, { status: 'ok' }>;
type Preview = Omit<Plan, 'groups'> & {
  groups: Array<
    Omit<Plan['groups'][number], 'source'> & { source?: Plan['groups'][number]['source'] }
  >;
};

const NOTHING = {
  'private-window': 'Tidy is not available in private windows.',
  'no-groups': 'No loose tabs in this window belong together.',
} as const;

/** The Tidy view (`#tidy`): preview, edit, then group or stash. Nothing happens on its own. */
export function TidyView({ transport }: { transport: PaletteTransport }) {
  const [preview, setPreview] = useState<Preview>();
  const [result, setResult] = useState<TidyResult>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const requestId = useRef('');

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await work();
    } catch {
      setMessage('That did not work.');
    } finally {
      setBusy(false);
    }
  };

  const look = () => {
    const id = crypto.randomUUID();
    requestId.current = id;
    void run(async () => {
      setResult(undefined);
      setPreview(undefined);
      const plan = await transport.send('tidy.plan', { requestId: id });
      requestId.current = '';
      if (plan.status === 'ok') setPreview(plan);
      else setMessage(NOTHING[plan.reason]);
    });
  };

  const apply = (mode: TidyMode) => {
    if (!preview) return;
    void run(async () => {
      const done = await transport.send('tidy.apply', {
        windowId: preview.windowId,
        mode,
        groups: preview.groups.map((g) => ({
          name: g.name,
          tabs: g.tabs.map((t) => ({ tabId: t.tabId, url: t.url })),
        })),
      });
      setPreview(undefined);
      setResult(done);
    });
  };

  const undo = () => {
    const last = result?.undo;
    if (!last) return;
    void run(async () => {
      const r =
        last.kind === 'group'
          ? await transport.send('tidy.undo', { id: last.id })
          : await transport.send('tabs.bulkUndo', { id: last.id });
      setResult({ summary: r.summary });
    });
  };

  const edit = (groups: Preview['groups']) => {
    if (preview) setPreview({ ...preview, groups: groups.filter((g) => g.tabs.length > 0) });
  };
  const tabs = preview?.groups.reduce((n, g) => n + g.tabs.length, 0) ?? 0;

  return (
    <div className="p-6 max-w-3xl mx-auto grid gap-4" data-testid="tidy-view">
      <h1 className="text-xl font-semibold">Tidy my tabs</h1>
      <p className="text-sm opacity-70">
        Looks at this window's tabs that are not pinned or grouped. Private sites are left out.
        Nothing moves until you choose, and you can undo it.
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={look}>
          Preview groups
        </button>
        {busy && requestId.current ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() =>
              void transport.send('ai.cancel', { requestId: requestId.current }).catch(() => {})
            }
          >
            Skip model names
          </button>
        ) : null}
      </div>
      {preview ? (
        <>
          <p className="text-sm" data-testid="tidy-source">
            Grouped by {preview.method === 'meaning' ? 'meaning' : 'site'}.
            {preview.left > 0 ? ` ${preview.left} left alone.` : ''}
            {preview.problem ? ` ${problemText(preview.problem)}` : ''}
          </p>
          {preview.groups.map((group, i) => (
            <fieldset
              // biome-ignore lint/suspicious/noArrayIndexKey: names are being edited
              key={i}
              className="card bg-base-100 border border-base-300 p-3 gap-1"
              aria-label={`Group ${i + 1}`}
            >
              <div className="flex gap-2">
                <input
                  className="input input-sm grow"
                  aria-label={`Name of group ${i + 1}`}
                  maxLength={40}
                  value={group.name}
                  onChange={(e) =>
                    edit(
                      // A name the person typed has no source to show.
                      preview.groups.map((g, j) =>
                        j === i ? { ...g, name: e.target.value, source: undefined } : g
                      )
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => edit(preview.groups.filter((_, j) => j !== i))}
                >
                  Remove group
                </button>
              </div>
              {group.source ? (
                <p className="text-xs opacity-70" data-testid="tidy-name-source">
                  {group.source === 'rule'
                    ? 'From your rule'
                    : group.source === 'model'
                      ? sourceText(preview.namedBy, preview.namedModel)
                      : sourceText()}
                </p>
              ) : null}
              <ul>
                {group.tabs.map((tab) => (
                  <li key={tab.tabId} className="flex gap-2 items-center text-sm">
                    <span className="grow truncate">{tab.title}</span>
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      aria-label={`Leave ${tab.title} out`}
                      onClick={() =>
                        edit(
                          preview.groups.map((g, j) =>
                            j === i
                              ? { ...g, tabs: g.tabs.filter((t) => t.tabId !== tab.tabId) }
                              : g
                          )
                        )
                      }
                    >
                      Leave out
                    </button>
                  </li>
                ))}
              </ul>
            </fieldset>
          ))}
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || tabs === 0}
              onClick={() => apply('group')}
            >
              Make tab groups
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || tabs === 0}
              onClick={() => apply('stash')}
            >
              Stash and close {tabs} tabs
            </button>
          </div>
        </>
      ) : null}
      <output aria-live="polite" className="text-sm block min-h-5">
        {result?.summary ?? message}
      </output>
      {result?.undo ? (
        <div>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={undo}>
            Undo
          </button>
        </div>
      ) : null}
    </div>
  );
}
