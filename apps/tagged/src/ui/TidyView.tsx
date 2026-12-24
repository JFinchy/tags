import { useEffect, useRef, useState } from 'react';
import type { TidyMode, TidyPlan, TidyResult } from '../domain/ai/tidy';
import { problemText, sourceText } from './ai-problem';
import { busyButton } from './FolderTagsPanel';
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
export function TidyView({
  transport,
  setup,
}: {
  transport: PaletteTransport;
  /** Inside the setup: tab groups only, a snapshot before the preview, and the Undo remembered. */
  setup?: {
    last?: { id: string; summary: string };
    beforeLook: () => Promise<void>;
    onResult: (undo: { id: string; summary: string } | null) => void;
    /** Which windows have tabs to group. With others, all of them can be grouped at once. */
    windows: { here: boolean; others: number };
  };
}) {
  const [previews, setPreviews] = useState<Preview[]>();
  const [everywhere, setEverywhere] = useState(false);
  const [result, setResult] = useState<TidyResult | undefined>(
    setup?.last && { summary: setup.last.summary, undo: { kind: 'group', id: setup.last.id } }
  );
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const requestId = useRef('');
  const output = useRef<HTMLOutputElement>(null);
  const [focusResult, setFocusResult] = useState(false);
  // The button that had focus may be gone once its work is done: move it to what it said.
  useEffect(() => {
    if (!focusResult || busy) return;
    output.current?.focus();
    setFocusResult(false);
  }, [focusResult, busy]);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await work();
    } catch {
      setMessage('That did not work.');
    } finally {
      setBusy(false);
      setFocusResult(true);
    }
  };

  const look = () => {
    if (busy) return;
    const id = crypto.randomUUID();
    requestId.current = id;
    void run(async () => {
      setResult(undefined);
      setPreviews(undefined);
      await setup?.beforeLook();
      let found: Preview[] = [];
      let nothing: string = NOTHING['no-groups'];
      if (everywhere) {
        found = (await transport.send('tidy.planAll', { requestId: id })).plans;
        nothing = 'No loose tabs in any window belong together.';
      } else {
        const plan = await transport.send('tidy.plan', { requestId: id });
        if (plan.status === 'ok') found = [plan];
        else nothing = NOTHING[plan.reason];
      }
      requestId.current = '';
      if (found.length === 0) {
        setMessage(nothing);
        return;
      }
      setPreviews(found);
      const n = found.reduce((sum, p) => sum + p.groups.length, 0);
      setMessage(`${n} ${n === 1 ? 'group' : 'groups'} suggested. Nothing has moved yet.`);
    });
  };

  const apply = (mode: TidyMode) => {
    const [first] = previews ?? [];
    if (!previews || !first) return;
    const chosen = previews.map((p) => ({
      windowId: p.windowId,
      groups: p.groups.map((g) => ({
        name: g.name,
        tabs: g.tabs.map((t) => ({ tabId: t.tabId, url: t.url })),
      })),
    }));
    void run(async () => {
      const done = everywhere
        ? await transport.send('tidy.applyAll', { windows: chosen })
        : await transport.send('tidy.apply', {
            windowId: first.windowId,
            mode,
            groups: chosen[0]?.groups ?? [],
          });
      setPreviews(undefined);
      setMessage('');
      setResult(done);
      if (done.undo) setup?.onResult({ id: done.undo.id, summary: done.summary });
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
      setMessage('');
      setResult({ summary: r.summary });
      setup?.onResult(null);
    });
  };

  const edit = (window: number, groups: Preview['groups']) =>
    setPreviews((old) =>
      old?.map((p, i) =>
        i === window ? { ...p, groups: groups.filter((g) => g.tabs.length > 0) } : p
      )
    );
  const tabs =
    previews?.reduce((sum, p) => sum + p.groups.reduce((n, g) => n + g.tabs.length, 0), 0) ?? 0;
  const others = setup?.windows.others ?? 0;
  const here = setup?.windows.here ?? true;
  const allLabel = here
    ? `All ${others + 1} windows. Each keeps its own tabs; one Undo for all.`
    : others === 1
      ? 'The other window. This one has nothing to group.'
      : `The other ${others} windows. This one has nothing to group. Each keeps its own tabs; one Undo for all.`;
  const scope = (all: boolean, label: string) => (
    <label className="flex items-center gap-2 cursor-pointer text-sm">
      <input
        type="radio"
        name="tidy-scope"
        className="radio radio-xs"
        checked={everywhere === all}
        disabled={busy}
        onChange={() => {
          setEverywhere(all);
          setPreviews(undefined);
          setMessage('');
        }}
      />
      {label}
    </label>
  );

  return (
    <div
      className={setup ? 'grid gap-4' : 'p-6 max-w-3xl mx-auto grid gap-4'}
      data-testid="tidy-view"
    >
      {setup ? null : (
        <>
          <h1 className="text-xl font-semibold">Tidy my tabs</h1>
          <p className="text-sm opacity-70">
            Looks at this window's tabs that are not pinned or grouped. Private sites are left out.
            Nothing moves until you choose, and you can undo it.
          </p>
        </>
      )}
      {others > 0 ? (
        <fieldset className="grid gap-1">
          <legend className="sr-only">Which windows to group</legend>
          {scope(
            false,
            others === 1
              ? 'This window only. Your other window is left alone.'
              : `This window only. Your other ${others} windows are left alone.`
          )}
          {scope(true, allLabel)}
        </fieldset>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          {...busyButton(busy, previews ? 'btn btn-sm' : 'btn btn-sm btn-primary')}
          onClick={look}
        >
          {setup ? 'Suggest groups' : 'Preview groups'}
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
      {previews?.map((preview, w) => {
        const before = previews.slice(0, w).reduce((n, p) => n + p.groups.length, 0);
        return (
          <section key={preview.windowId} className="grid gap-2">
            {previews.length > 1 ? <h3 className="font-medium text-sm">Window {w + 1}</h3> : null}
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
                aria-label={`Group ${before + i + 1}`}
              >
                <div className="flex gap-2">
                  <input
                    className="input input-sm grow"
                    aria-label={`Name of group ${before + i + 1}`}
                    maxLength={40}
                    dir="auto"
                    value={group.name}
                    onChange={(e) =>
                      edit(
                        w,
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
                    onClick={() =>
                      edit(
                        w,
                        preview.groups.filter((_, j) => j !== i)
                      )
                    }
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
                      <span className="grow truncate">
                        <bdi>{tab.title}</bdi>
                      </span>
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost"
                        aria-label={`Leave ${tab.title} out`}
                        onClick={() =>
                          edit(
                            w,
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
          </section>
        );
      })}
      {previews ? (
        <div className="flex gap-2">
          <button
            type="button"
            {...busyButton(busy || tabs === 0, setup ? 'btn btn-sm btn-primary' : 'btn btn-sm')}
            onClick={() => {
              if (tabs > 0) apply('group');
            }}
          >
            Make tab groups
          </button>
          {setup ? null : (
            <button
              type="button"
              {...busyButton(busy || tabs === 0, 'btn btn-sm')}
              onClick={() => {
                if (tabs > 0) apply('stash');
              }}
            >
              Stash and close {tabs} tabs
            </button>
          )}
        </div>
      ) : null}
      <output ref={output} tabIndex={-1} aria-live="polite" className="text-sm block min-h-5">
        {result?.summary ?? message}
      </output>
      {result?.undo ? (
        <div>
          <button type="button" {...busyButton(busy, 'btn btn-sm')} onClick={undo}>
            Undo
          </button>
        </div>
      ) : null}
    </div>
  );
}
