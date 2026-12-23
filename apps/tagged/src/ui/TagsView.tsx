import { useCallback, useEffect, useRef, useState } from 'react';
import type { TagPreview, TagRow } from '../background/messages.tags';
import { TAG_COLORS, type TagColor } from '../domain/db';
import { ancestorNames, leafName, ONLY_PREFIX } from '../domain/tags/match';
import { fold, normaliseTagName } from '../domain/tags/names';
import type { TagChange } from '../domain/tags/subtree';
import type { PaletteTransport } from './runtime-client';

const searchHref = (term: string) => `#search?${new URLSearchParams({ q: `${term} ` })}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface Draft {
  name: string;
  op: 'rename' | 'delete';
  to: string;
  scope: 'only' | 'all';
}

const changeOf = (d: Draft): TagChange =>
  d.op === 'rename'
    ? { op: 'rename', name: d.name, to: d.to }
    : { op: 'delete', name: d.name, scope: d.scope };

const unchanged = (d: Draft) => d.op === 'rename' && ['', d.name].includes(normaliseTagName(d.to));

/** The rows to show: those matching the filter with their parents, else all not collapsed. */
function visibleRows(rows: readonly TagRow[], filter: string, closed: ReadonlySet<string>) {
  const wanted = fold(filter.trim());
  if (!wanted) return rows.filter((r) => !ancestorNames(fold(r.name)).some((n) => closed.has(n)));
  const keys = new Set(
    rows.flatMap((r) => {
      const key = fold(r.name);
      return key.includes(wanted) ? [...ancestorNames(key), key] : [];
    })
  );
  return rows.filter((r) => keys.has(fold(r.name)));
}

function workspaceUse(affected: TagPreview['affected']): string {
  const uses = affected.map((w) => {
    const how =
      w.includes && w.excludes ? 'includes and excludes' : w.includes ? 'includes' : 'excludes';
    return `${w.name} ${how} it`;
  });
  const [count, verb] =
    affected.length === 1 ? ['1 workspace', 'uses'] : [`${affected.length} workspaces`, 'use'];
  return `${count} ${verb} this tag: ${uses.join(', ')}.`;
}

function PreviewText({ preview, op }: { preview: TagPreview; op: Draft['op'] }) {
  return (
    <div data-testid="tag-preview">
      <p>
        Changes {plural(preview.tags, 'tag')} on {plural(preview.pages, 'page')}
        {preview.merges > 0 ? `, merging ${preview.merges} into existing tags` : ''}
        {preview.rules > 0 ? `, ${plural(preview.rules, 'site rule')}` : ''}
        {preview.learned > 0 ? `, ${plural(preview.learned, 'learned rule')}` : ''}.
      </p>
      {preview.affected.length > 0 ? (
        <p className="text-warning">
          {workspaceUse(preview.affected)}
          {op === 'delete'
            ? ' Deleting takes it out of those lists, unless the entry still covers other tags. Cancel to keep them.'
            : ''}
        </p>
      ) : null}
    </div>
  );
}

/** The tag list: indented and collapsible, with rename, merge, delete, colour and Undo. */
export function TagsView({ transport }: { transport: PaletteTransport }) {
  const [rows, setRows] = useState<TagRow[]>();
  const [undo, setUndo] = useState<string>();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState<Draft>();
  const [preview, setPreview] = useState<TagPreview>();
  const [status, setStatus] = useState('');
  const [finishing, setFinishing] = useState(false);
  const [filter, setFilter] = useState('');
  /** Counts edits of the draft, so a late preview never attaches to an edited one. */
  const edits = useRef(0);
  const opener = useRef<HTMLElement>(undefined);
  const output = useRef<HTMLOutputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const opened = draft ? `${draft.op} ${draft.name}` : '';
  useEffect(() => {
    if (opened) form.current?.querySelector<HTMLElement>('input, select, button')?.focus();
  }, [opened]);

  const load = useCallback(
    () =>
      transport.send('tags.tree', {}).then(
        (r) => {
          setRows(r.rows);
          setUndo(r.undo);
          setFinishing(r.finishing === true);
        },
        () => setStatus('Could not load your tags.')
      ),
    [transport]
  );
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (work: () => Promise<string>) => {
    try {
      setStatus(await work());
    } catch {
      setStatus('That did not work.');
    }
    await load();
  };
  const edit = (next: Draft | undefined) => {
    edits.current += 1;
    setDraft(next);
    setPreview(undefined);
  };
  const open = (next: Draft, from: HTMLElement) => {
    opener.current = from;
    edit(next);
  };
  const close = () => {
    edit(undefined);
    opener.current?.focus();
  };
  /** The preview of the draft as it is now; undefined when it was edited while we asked. */
  const ask = async (d: Draft) => {
    const at = edits.current;
    const r = await transport.send('tags.preview', changeOf(d));
    return at === edits.current ? r : undefined;
  };
  const check = async (d: Draft) => {
    const r = await ask(d);
    if (!r) return;
    setPreview(r.preview);
    setStatus(r.error ?? '');
  };
  // Only what the person was shown is applied: a merge that appeared since is shown first.
  const apply = async (d: Draft, shown: TagPreview) => {
    const r = await ask(d);
    if (!r) return;
    if (JSON.stringify(r.preview) !== JSON.stringify(shown)) {
      setPreview(r.preview);
      setStatus(r.error ?? 'This changed since the preview. Check it again.');
      return;
    }
    await act(async () => {
      const done = await transport.send('tags.apply', changeOf(d));
      edit(undefined);
      output.current?.focus();
      return done.summary;
    });
  };
  const submit = (d: Draft) => {
    if (unchanged(d)) return;
    void (preview ? apply(d, preview) : check(d)).catch(() => setStatus('That did not work.'));
  };

  const toggle = (name: string) =>
    setClosed((old) => {
      const next = new Set(old);
      if (!next.delete(fold(name))) next.add(fold(name));
      return next;
    });

  return (
    <div className="p-6 max-w-3xl mx-auto grid gap-3" data-testid="tags-view">
      <h1 className="text-xl font-semibold">Tags</h1>
      <p className="text-sm opacity-70">
        A slash nests a tag: work/client-a sits under work. #work finds everything under it, =#work
        only the tag itself.
      </p>
      {/* Stays in view in a long list, so the result and Undo are never scrolled away. */}
      <div className="sticky top-0 z-10 bg-base-100 grid gap-2">
        <output ref={output} tabIndex={-1} aria-live="polite" className="text-sm">
          {status}
        </output>
        {finishing ? <p className="text-sm text-warning">Finishing the last change…</p> : null}
        {undo ? (
          <div className="alert alert-soft">
            <span>{undo}</span>
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => void act(async () => (await transport.send('tags.undo', {})).summary)}
            >
              Undo
            </button>
          </div>
        ) : null}
        <input
          type="search"
          className="input input-sm"
          aria-label="Filter tags"
          placeholder="Filter tags"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {rows?.length === 0 ? <p>No tags yet.</p> : null}
      <ul aria-label="Tag list" className="grid gap-1">
        {visibleRows(rows ?? [], filter, closed).map((row) => (
          <li key={row.name} data-testid="tag-row" style={{ paddingLeft: `${row.depth * 1.5}rem` }}>
            <div className="flex items-center gap-2">
              {row.hasChildren ? (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  aria-expanded={!closed.has(fold(row.name))}
                  aria-label={`Show tags under ${row.name}`}
                  onClick={() => toggle(row.name)}
                >
                  {closed.has(fold(row.name)) ? '▸' : '▾'}
                </button>
              ) : (
                <span className="btn btn-xs btn-ghost" aria-hidden style={{ visibility: 'hidden' }}>
                  ▸
                </span>
              )}
              <a
                className={`tg tg-${row.color ?? 'grey'} tagged-tag`}
                href={searchHref(`#${row.name}`)}
                title={`#${row.name}`}
              >
                #{leafName(row.name)}
              </a>
              <span className="text-sm opacity-70">{plural(row.count, 'page')}</span>
              <span className="ml-auto flex gap-1">
                {row.hasChildren && row.isTag ? (
                  <a
                    className="btn btn-xs btn-ghost"
                    href={searchHref(`${ONLY_PREFIX}${row.name}`)}
                    aria-label={`Only #${row.name}`}
                  >
                    Only this tag
                  </a>
                ) : null}
                {row.isTag ? (
                  <select
                    className="select select-sm select-bordered"
                    aria-label={`Colour of ${row.name}`}
                    value={row.inherits ? '' : row.color}
                    onChange={(e) =>
                      void act(async () => {
                        await transport.send('tags.setColor', {
                          name: row.name,
                          color: (e.target.value || null) as TagColor | null,
                        });
                        return '';
                      })
                    }
                  >
                    <option value="">inherited</option>
                    {TAG_COLORS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : null}
                <button
                  type="button"
                  className="btn btn-xs"
                  aria-label={`Rename ${row.name}`}
                  onClick={(e) =>
                    open(
                      { name: row.name, op: 'rename', to: row.name, scope: 'only' },
                      e.currentTarget
                    )
                  }
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  aria-label={`Delete ${row.name}`}
                  onClick={(e) =>
                    open(
                      { name: row.name, op: 'delete', to: '', scope: row.isTag ? 'only' : 'all' },
                      e.currentTarget
                    )
                  }
                >
                  Delete
                </button>
              </span>
            </div>
            {draft?.name === row.name ? (
              <form
                ref={form}
                className="bg-base-200 rounded-field p-2 mt-1 grid gap-2 text-sm"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') close();
                }}
                onSubmit={(e) => {
                  e.preventDefault();
                  submit(draft);
                }}
              >
                {draft.op === 'rename' ? (
                  <label className="flex items-center gap-2">
                    New name
                    <input
                      className="input input-sm"
                      value={draft.to}
                      onChange={(e) => edit({ ...draft, to: e.target.value })}
                    />
                  </label>
                ) : row.hasChildren ? (
                  <label className="flex items-center gap-2">
                    What to delete
                    <select
                      className="select select-sm select-bordered"
                      value={draft.scope}
                      onChange={(e) => edit({ ...draft, scope: e.target.value as Draft['scope'] })}
                    >
                      {row.isTag ? <option value="only">Only this tag</option> : null}
                      <option value="all">This tag and everything under it</option>
                    </select>
                  </label>
                ) : null}
                {preview ? <PreviewText preview={preview} op={draft.op} /> : null}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="btn btn-xs btn-primary"
                    disabled={unchanged(draft)}
                  >
                    {!preview ? 'Preview' : draft.op === 'rename' ? 'Rename' : 'Delete'}
                  </button>
                  <button type="button" className="btn btn-xs" onClick={close}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
