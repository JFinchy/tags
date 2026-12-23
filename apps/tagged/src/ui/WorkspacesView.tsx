import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import type { WorkspacePreview, WorkspaceView } from '../background/messages.workspaces';
import { TAG_COLORS, type TagColor } from '../domain/db';
import { sameTag, showTerm, termName } from '../domain/tags/match';
import { colorForName } from '../domain/tags/names';
import { MAX_WORKSPACE_NAME, type WorkspaceInput } from '../domain/workspaces/types';
import type { PaletteTransport } from './runtime-client';
import { chipProps } from './TagChip';

type List = MessageMap['workspaces.list']['result'];
interface Draft {
  id?: string;
  name: string;
  color: TagColor;
  include: string;
  exclude: string;
}

const EMPTY: Draft = { name: '', color: 'blue', include: '', exclude: '' };
/**
 * Tag names have no spaces but may contain commas, so only spaces separate. A comma typed after a
 * tag is dropped, unless that is exactly how a tag already on the workspace is spelled.
 */
export const tagsOf = (text: string, known: readonly string[] = []) =>
  text
    .split(/\s+/u)
    .map((t) => (known.includes(t) ? t : t.replace(/,+$/u, '')))
    .filter(Boolean);

function Chip({
  tag,
  negated,
  colors,
}: {
  tag: string;
  negated?: boolean;
  colors: Record<string, TagColor>;
}) {
  const name = termName(tag);
  const color = Object.entries(colors).find(([n]) => sameTag(n, name))?.[1] ?? colorForName(name);
  const chip = chipProps(tag);
  return (
    <span className={`tg tg-${color} tagged-tag${negated ? ' tg-neg' : ''}`} title={chip.title}>
      {negated ? '-' : ''}
      {chip.text}
    </span>
  );
}

/** An exclude that names no tag keeps nothing out, and must not look as if it did. */
function EmptyExcludes({ terms }: { terms: readonly string[] }) {
  if (terms.length === 0) return null;
  return (
    <p className="text-warning text-sm">
      Excludes {terms.map(showTerm).join(', ')}, but no tag has that name, so it keeps nothing out.
    </p>
  );
}

function Preview({ preview }: { preview: WorkspacePreview }) {
  return (
    <div className="text-sm space-y-1" data-testid="workspace-preview">
      <EmptyExcludes terms={preview.emptyExcludes} />
      {preview.conflicts.length > 0 ? (
        <p className="text-warning">
          {preview.conflicts.map(showTerm).join(', ')} is both included and excluded; exclude wins.
        </p>
      ) : null}
      <p>
        {preview.matched.length}
        {preview.truncated ? '+' : ''} {preview.matched.length === 1 ? 'page' : 'pages'}
      </p>
      <ul>
        {preview.matched.slice(0, 20).map((p) => (
          <li key={p.url} className="truncate">
            {p.title}
          </li>
        ))}
      </ul>
      {preview.bumped.length > 0 ? (
        <details open className="bg-base-200 rounded-field p-2 text-xs">
          <summary>Bumped out: {preview.bumped.length}</summary>
          <ul>
            {preview.bumped.map((p) => (
              <li key={p.url} className="flex gap-2">
                <span className="truncate">{p.title}</span>
                <span className="ml-auto shrink-0">
                  bumped because {p.because.map(showTerm).join(', ')}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** A group renamed in Chrome: rename the workspace too, or unlink. */
function RenameOffers({
  offers,
  onResolve,
}: {
  offers: List['renames'];
  onResolve(groupId: number, action: 'rename' | 'unlink'): void;
}) {
  return (
    <>
      {offers.map((o) => (
        <div key={o.groupId} role="alert" className="alert alert-warning">
          <span>
            The group of @{o.name} was renamed to “{o.title}”.
          </span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => onResolve(o.groupId, 'rename')}
          >
            Rename workspace
          </button>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => onResolve(o.groupId, 'unlink')}
          >
            Unlink
          </button>
        </div>
      ))}
    </>
  );
}

/** The Workspaces view (`#workspaces`, full tab): saved tag queries, opened as tab groups. */
export function WorkspacesView({ transport }: { transport: PaletteTransport }) {
  const [list, setList] = useState<List>();
  const [draft, setDraft] = useState<Draft>();
  const [preview, setPreview] = useState<WorkspacePreview>();
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<{
    id: string;
    token: string;
    where?: 'window';
    add?: boolean;
  }>();
  /** Workspaces whose last open found matches outside the group. */
  const [more, setMore] = useState<{ id: string; count: number }>();
  const [deleted, setDeleted] = useState<{ input: WorkspaceInput; groupIds: number[] }>();
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const r = await transport.send('workspaces.list', {});
      if (alive.current) setList(r);
    } catch {
      if (alive.current) setMessage('Could not read your workspaces.');
    }
  }, [transport]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      alive.current = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const include = draft?.include;
  const exclude = draft?.exclude;
  useEffect(() => {
    if (include === undefined || exclude === undefined) return setPreview(undefined);
    let current = true;
    transport
      .send('workspaces.preview', { include: tagsOf(include), exclude: tagsOf(exclude) })
      .then((r) => current && setPreview(r))
      .catch(() => current && setPreview(undefined));
    return () => {
      current = false;
    };
  }, [transport, include, exclude]);

  const act = async (fn: () => Promise<string>, failed = 'That did not work.') => {
    try {
      const text = await fn();
      if (alive.current) setMessage(text);
    } catch {
      if (alive.current) setMessage(failed);
    }
    await refresh();
  };

  const open = (w: WorkspaceView, where?: 'window', token?: string, add?: boolean) =>
    act(async () => {
      const r = await transport.send('workspaces.open', {
        id: w.id,
        ...(where ? { where } : {}),
        ...(token ? { confirm: token } : {}),
        ...(add ? { add } : {}),
      });
      setConfirm(r.status === 'confirm' ? { id: w.id, token: r.token, where, add } : undefined);
      setMore(r.status === 'jumped' && r.more > 0 ? { id: w.id, count: r.more } : undefined);
      return r.summary;
    });

  const save = () => {
    if (!draft) return;
    const current = list?.workspaces.find((w) => w.id === draft.id);
    const known = [...(current?.include ?? []), ...(current?.exclude ?? [])];
    if (draft.name.trim().length > MAX_WORKSPACE_NAME) {
      setMessage(`Not saved: a name can be at most ${MAX_WORKSPACE_NAME} characters.`);
      return;
    }
    void act(async () => {
      await transport.send('workspaces.save', {
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name,
        color: draft.color,
        include: tagsOf(draft.include, known),
        exclude: tagsOf(draft.exclude, known),
      });
      setDraft(undefined);
      return 'Saved';
    }, 'Not saved: give it a name no other workspace uses.');
  };

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3">
        <div>
          <h1 className="text-lg font-semibold">Workspaces</h1>
          <p className="text-xs opacity-70">
            Saved tag queries. Include tags, exclude tags; exclude wins. Opening one creates a tab
            group, or jumps to it if it is already open.
          </p>
        </div>
        <button type="button" className="btn btn-sm ml-auto" onClick={() => setDraft(EMPTY)}>
          New workspace
        </button>
      </div>
      <output aria-live="polite" className="text-sm block min-h-5">
        {message}
      </output>
      <RenameOffers
        offers={list?.renames ?? []}
        onResolve={(groupId, action) => {
          const offer = list?.renames.find((r) => r.groupId === groupId);
          const tooLong = (offer?.title.length ?? 0) > MAX_WORKSPACE_NAME;
          void act(
            async () => {
              await transport.send('workspaces.renameResolve', { groupId, action });
              return action === 'rename' ? 'Workspace renamed' : 'Unlinked';
            },
            tooLong
              ? `Not changed: a name can be at most ${MAX_WORKSPACE_NAME} characters.`
              : 'Not changed: another workspace already has that name.'
          );
        }}
      />
      {deleted ? (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            void act(async () => {
              const { id } = await transport.send('workspaces.save', deleted.input);
              // The worker refuses a group that is gone, shared or linked elsewhere by now.
              for (const groupId of deleted.groupIds) {
                await transport.send('workspaces.link', { id, groupId });
              }
              setDeleted(undefined);
              return `Restored @${deleted.input.name}`;
            }, 'Could not restore it: that name is in use.')
          }
        >
          Undo delete of @{deleted.input.name}
        </button>
      ) : null}
      {draft ? (
        <form
          className="card card-border bg-base-100 p-4 gap-2"
          aria-label="Workspace editor"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {(['name', 'include', 'exclude'] as const).map((field) => (
            <label key={field} className="grid gap-1 text-sm">
              {field === 'name' ? 'Name' : field === 'include' ? 'Include tags' : 'Exclude tags'}
              <input
                className="input input-sm input-bordered"
                value={draft[field]}
                onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
              />
            </label>
          ))}
          <label className="grid gap-1 text-sm">
            Colour
            <select
              className="select select-sm select-bordered"
              value={draft.color}
              onChange={(e) => setDraft({ ...draft, color: e.target.value as TagColor })}
            >
              {TAG_COLORS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {preview ? <Preview preview={preview} /> : null}
          <div className="flex gap-2">
            <button type="submit" className="btn btn-sm btn-primary">
              Save
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setDraft(undefined)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {list && list.workspaces.length === 0 ? <p className="text-sm">No workspaces yet.</p> : null}
      <div className="grid lg:grid-cols-3 sm:grid-cols-2 gap-4">
        {list?.workspaces.map((w) => (
          <article
            key={w.id}
            aria-label={w.name}
            className="card card-border bg-base-100 p-4 gap-2"
          >
            <div className="flex items-center gap-2">
              <span className={`ws-dot tg-${w.color}`} aria-hidden="true" />
              <h2 className="font-semibold">@{w.name}</h2>
              <span className="ml-auto badge badge-sm">{w.grouped ? 'open' : 'closed'}</span>
            </div>
            <EmptyExcludes terms={w.preview.emptyExcludes} />
            <div className="flex flex-wrap gap-1.5 text-xs">
              include{' '}
              {w.include.map((t) => (
                <Chip key={t} tag={t} colors={list.tagColors} />
              ))}
              {w.include.length === 0 ? 'nothing' : null}
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              exclude{' '}
              {w.exclude.map((t) => (
                <Chip key={t} tag={t} colors={list.tagColors} negated />
              ))}
              {w.exclude.length === 0 ? 'none' : null}
            </div>
            <Preview preview={w.preview} />
            {w.elsewhere.map((e) => (
              <button
                key={e.tabId}
                type="button"
                className="btn btn-xs justify-start"
                onClick={() =>
                  void act(async () => {
                    await transport.send('results.open', {
                      target: { kind: 'tab', tabId: e.tabId },
                    });
                    return '';
                  })
                }
              >
                <span className="truncate">
                  {e.title}: open in {e.place} → jump
                </span>
              </button>
            ))}
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-sm btn-primary flex-1"
                onClick={() => void open(w)}
              >
                {w.grouped ? 'Jump to group' : 'Open as group'}
              </button>
              {!w.grouped ? (
                <button type="button" className="btn btn-sm" onClick={() => void open(w, 'window')}>
                  New window
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() =>
                  setDraft({
                    id: w.id,
                    name: w.name,
                    color: w.color,
                    include: w.include.join(' '),
                    exclude: w.exclude.join(' '),
                  })
                }
              >
                Edit
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() =>
                  void act(async () => {
                    const { groupIds = [] } = await transport.send('workspaces.delete', {
                      id: w.id,
                    });
                    const { name, color, include, exclude } = w;
                    setDeleted({ input: { name, color, include, exclude }, groupIds });
                    return `Deleted @${w.name}. Its tabs and pages are untouched.`;
                  })
                }
              >
                Delete
              </button>
            </div>
            {w.linkable.map((groupId) => (
              <button
                key={groupId}
                type="button"
                className="btn btn-xs"
                onClick={() =>
                  void act(async () => {
                    const r = await transport.send('workspaces.link', { id: w.id, groupId });
                    return r.linked
                      ? `Linked the group to @${w.name}`
                      : 'That group cannot be linked.';
                  })
                }
              >
                Link to workspace
              </button>
            ))}
            {more?.id === w.id ? (
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void open(w, undefined, undefined, true)}
              >
                Add them ({more.count})
              </button>
            ) : null}
            {confirm?.id === w.id ? (
              <button
                type="button"
                className="btn btn-sm btn-warning"
                onClick={() => void open(w, confirm.where, confirm.token, confirm.add)}
              >
                Yes, open them
              </button>
            ) : null}
          </article>
        ))}
      </div>
    </div>
  );
}
