import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceView } from '../../../background/messages.workspaces';
import { byKind } from '../../../domain/about/kinds';
import type { ActiveWorkspaceState } from '../../../domain/workspaces/switch';
import type { PaletteTransport } from '../../runtime-client';
import { Icon } from '../icons';
import { Button, EmptyState, Menu, type MenuItem, Tag, TagSuggest } from '../parts';
import { useTagOptions } from '../tag-source';
import { useLoad } from '../use-rpc';
import { WorkspaceEditorScreen } from './WorkspaceEditorScreen';
import './workspaces.css';

type WsSub = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; ws: WorkspaceView };

interface WorkspacesScreenProps {
  transport: PaletteTransport;
  activeWorkspace?: ActiveWorkspaceState;
  /** The workspace to scroll to: it was just made. */
  goTo?: string | undefined;
  /** The steps of a workspace, or to write some (`tags-bazv`). */
  onSteps?: (id: string) => void;
  onActiveChange: (ws: ActiveWorkspaceState | undefined) => void;
  onSaid: (text: string, step?: string) => void;
  onProblem: (text: string) => void;
}

const PAGE_SLICE = 50;

/**
 * Workspaces view (`tags-4f94`, `tags-yft3`): inline include/exclude tags with warnings,
 * open all / own window / group / confirm >20 / add-them, link to tab group, group-rename
 * offers, safe switch with first-switch warning, undo delete, and 200+ page support.
 */
export function WorkspacesScreen({
  transport,
  activeWorkspace,
  goTo,
  onSteps,
  onActiveChange,
  onSaid,
  onProblem,
}: WorkspacesScreenProps) {
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [sub, setSub] = useState<WsSub>({ kind: 'none' });
  const [menu, setMenu] = useState<{ ws: WorkspaceView; x: number; y: number } | null>(null);
  const [incInputs, setIncInputs] = useState<Record<string, string>>({});
  const [excInputs, setExcInputs] = useState<Record<string, string>>({});
  const [confirmOpen, setConfirmOpen] = useState<{
    id: string;
    token: string;
    summary: string;
  } | null>(null);
  const [addOffer, setAddOffer] = useState<{ id: string; more: number } | null>(null);
  const [switchWarn, setSwitchWarn] = useState<{
    id: string;
    name: string;
    summary: string;
  } | null>(null);
  const [deletedUndo, setDeletedUndo] = useState<{ ws: WorkspaceView; historyId?: string } | null>(
    null
  );
  const latestRulesRef = useRef<Record<string, { include: string[]; exclude: string[] }>>({});
  const ruleQueueRef = useRef<Record<string, Promise<void>>>({});
  const ruleInFlightRef = useRef<Record<string, number>>({});
  const newWsBtnRef = useRef<HTMLButtonElement>(null);
  const undoDeleteBtnRef = useRef<HTMLButtonElement>(null);
  const lastMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasSubRef = useRef(false);

  useEffect(() => {
    if (sub.kind !== 'none') {
      wasSubRef.current = true;
    } else if (wasSubRef.current) {
      wasSubRef.current = false;
      newWsBtnRef.current?.focus();
    }
  }, [sub.kind]);

  useEffect(() => {
    if (deletedUndo) {
      undoDeleteBtnRef.current?.focus();
    }
  }, [deletedUndo]);

  const loaded = useLoad(transport, 'workspaces.list', ['tabs', 'groups', 'saved', 'history'], {});
  const options = useTagOptions(transport);

  const workspaces = useMemo(() => loaded.value?.workspaces ?? [], [loaded.value]);
  const renames = useMemo(() => loaded.value?.renames ?? [], [loaded.value]);
  const tagColors = loaded.value?.tagColors ?? {};
  const reload = loaded.load;

  useEffect(() => {
    if (!loaded.value) return;
    for (const w of loaded.value.workspaces) {
      if ((ruleInFlightRef.current[w.id] ?? 0) === 0) {
        latestRulesRef.current[w.id] = { include: w.include, exclude: w.exclude };
      }
    }
  }, [loaded.value]);

  const there = workspaces.some((w) => w.id === goTo);
  useEffect(() => {
    if (there) document.querySelector(`[data-space="${goTo}"]`)?.scrollIntoView({ block: 'start' });
  }, [there, goTo]);

  const updateRule = useCallback(
    (
      ws: WorkspaceView,
      compute: (cur: { include: string[]; exclude: string[] }) => {
        include: string[];
        exclude: string[];
      }
    ) => {
      const cur = latestRulesRef.current[ws.id] ?? { include: ws.include, exclude: ws.exclude };
      const next = compute(cur);
      latestRulesRef.current[ws.id] = next;
      ruleInFlightRef.current[ws.id] = (ruleInFlightRef.current[ws.id] ?? 0) + 1;
      const prev = ruleQueueRef.current[ws.id] ?? Promise.resolve();
      const task = prev
        .catch(() => undefined)
        .then(async () => {
          try {
            await transport.send('workspaces.save', {
              id: ws.id,
              name: ws.name,
              color: ws.color,
              include: next.include,
              exclude: next.exclude,
              ...(ws.emoji !== undefined ? { emoji: ws.emoji } : {}),
            });
            await reload();
          } catch {
            if ((ruleInFlightRef.current[ws.id] ?? 0) <= 1) {
              delete latestRulesRef.current[ws.id];
            }
            onProblem('Could not update workspace tags.');
          } finally {
            ruleInFlightRef.current[ws.id] = Math.max(0, (ruleInFlightRef.current[ws.id] ?? 1) - 1);
          }
        });
      ruleQueueRef.current[ws.id] = task;
      return task;
    },
    [onProblem, reload, transport]
  );

  const handleOpen = useCallback(
    async (
      wsId: string,
      opts: { where?: 'group' | 'window'; confirm?: string; add?: boolean } = {}
    ) => {
      try {
        const res = await transport.send('workspaces.open', { id: wsId, ...opts });
        if (res.status === 'confirm') {
          setConfirmOpen({ id: wsId, token: res.token, summary: res.summary });
          return;
        }
        setConfirmOpen(null);
        if (res.status === 'jumped' && res.more > 0) {
          setAddOffer({ id: wsId, more: res.more });
        } else {
          setAddOffer(null);
        }
        onSaid(res.summary);
        await reload();
      } catch {
        onProblem('Could not open that workspace.');
      }
    },
    [onProblem, onSaid, reload, transport]
  );

  const handleSwitch = useCallback(
    async (ws: WorkspaceView, acknowledge = false) => {
      try {
        const res = await transport.send('workspaces.switch', {
          id: ws.id,
          ...(acknowledge ? { acknowledge: true } : {}),
        });
        if (res.status === 'warn') {
          setSwitchWarn({ id: ws.id, name: ws.name, summary: res.summary });
          return;
        }
        setSwitchWarn(null);
        if (res.status === 'switched') {
          onActiveChange(res.active);
        }
        onSaid(res.summary);
        await reload();
      } catch {
        onProblem('Could not switch workspace.');
      }
    },
    [onActiveChange, onProblem, onSaid, reload, transport]
  );

  const handleKinds = async (ws: WorkspaceView) => {
    try {
      const { summary, step } = await transport.send('project.kinds', { id: ws.id, on: !ws.kinds });
      onSaid(summary, step);
      await reload();
    } catch {
      onProblem('Could not change how that workspace is shown.');
    }
  };

  const handleDelete = async (ws: WorkspaceView) => {
    try {
      const res = await transport.send('workspaces.delete', { id: ws.id });
      if (res.deleted) {
        setDeletedUndo({ ws, historyId: res.historyId });
        if (activeWorkspace?.id === ws.id) {
          await transport.send('workspaces.leave', {}).catch(() => undefined);
          onActiveChange(undefined);
        }
        onSaid(`Deleted @${ws.name}`);
        await reload();
      }
    } catch {
      onProblem('Could not delete that workspace.');
    }
  };

  const handleUndoDelete = async () => {
    if (!deletedUndo) return;
    const { ws, historyId } = deletedUndo;
    setDeletedUndo(null);
    try {
      if (historyId) {
        const res = await transport.send('history.undo', { id: historyId });
        if (!res.ok) {
          onProblem(res.notes[0] ?? 'Could not restore that workspace.');
          await reload();
          return;
        }
      } else {
        await transport.send('workspaces.save', {
          name: ws.name,
          color: ws.color,
          include: ws.include,
          exclude: ws.exclude,
          ...(ws.emoji !== undefined ? { emoji: ws.emoji } : {}),
          ...(ws.note !== undefined ? { note: ws.note } : {}),
        });
      }
      onSaid(`Restored @${ws.name}`);
      await reload();
    } catch {
      onProblem('Could not restore that workspace.');
    }
  };

  const menuItems: MenuItem[] = menu
    ? [
        ...(menu.ws.preview.matched.length > 0
          ? [
              {
                id: 'open',
                label: 'Open as group',
                onSelect: () => void handleOpen(menu.ws.id),
              },
              {
                id: 'window',
                label: 'Open in its own window',
                onSelect: () => void handleOpen(menu.ws.id, { where: 'window' }),
              },
            ]
          : []),
        ...(menu.ws.linkable.length > 0
          ? [
              {
                id: 'link',
                label: 'Link to workspace',
                onSelect: () =>
                  void transport
                    .send('workspaces.link', { id: menu.ws.id, groupId: menu.ws.linkable[0]! })
                    .then(() => {
                      onSaid(`Linked the group to @${menu.ws.name}`);
                      return reload();
                    })
                    .catch(() => onProblem('Could not link that group.')),
              },
            ]
          : []),
        {
          id: 'kinds',
          label: menu.ws.kinds ? 'Show as one list' : 'Sort by kind of page',
          onSelect: () => void handleKinds(menu.ws),
        },
        ...(onSteps && (menu.ws.steps || menu.ws.preview.matched.length > 0)
          ? [
              {
                id: 'steps',
                label: menu.ws.steps ? 'Steps' : 'Add steps, for a push or a routine',
                onSelect: () => onSteps(menu.ws.id),
              },
            ]
          : []),
        { id: 'edit', label: 'Edit', onSelect: () => setSub({ kind: 'edit', ws: menu.ws }) },
        {
          id: 'delete',
          label: 'Delete',
          danger: true,
          onSelect: () => void handleDelete(menu.ws),
        },
      ]
    : [];

  if (sub.kind === 'new') {
    return (
      <WorkspaceEditorScreen
        transport={transport}
        onBack={() => setSub({ kind: 'none' })}
        onDone={(s) => {
          setSub({ kind: 'none' });
          onSaid(s);
          void reload();
        }}
      />
    );
  }
  if (sub.kind === 'edit') {
    return (
      <WorkspaceEditorScreen
        transport={transport}
        existing={sub.ws}
        onBack={() => setSub({ kind: 'none' })}
        onDone={(s) => {
          setSub({ kind: 'none' });
          onSaid(s);
          void reload();
        }}
      />
    );
  }

  return (
    <div className="ws-shell">
      <div className="ws-head">
        <p className="soft small">
          A workspace is every page with certain tags. Change its tags and its pages change by
          themselves.
        </p>
        <button
          type="button"
          className="btn go"
          data-part="button"
          ref={newWsBtnRef}
          onClick={() => setSub({ kind: 'new' })}
        >
          New workspace
        </button>
      </div>

      {deletedUndo ? (
        <output className="ws-banner">
          <span>Deleted @{deletedUndo.ws.name}.</span>
          <button
            type="button"
            className="btn"
            data-part="button"
            ref={undoDeleteBtnRef}
            onClick={() => void handleUndoDelete()}
          >
            Undo delete of @{deletedUndo.ws.name}
          </button>
        </output>
      ) : null}

      {confirmOpen ? (
        <div className="ws-banner" role="alertdialog" aria-label="Confirm open workspace">
          <span>{confirmOpen.summary}</span>
          <Button
            variant="go"
            onClick={() => void handleOpen(confirmOpen.id, { confirm: confirmOpen.token })}
          >
            Yes, open them
          </Button>
          <Button onClick={() => setConfirmOpen(null)}>Cancel</Button>
        </div>
      ) : null}

      {addOffer ? (
        <output className="ws-banner">
          <span>More pages match this workspace.</span>
          <Button variant="go" onClick={() => void handleOpen(addOffer.id, { add: true })}>
            Add them ({addOffer.more})
          </Button>
          <Button onClick={() => setAddOffer(null)}>Not now</Button>
        </output>
      ) : null}

      {switchWarn ? (
        <div className="ws-banner" role="alertdialog" aria-label="Switch workspace warning">
          <span>{switchWarn.summary}</span>
          <Button
            variant="go"
            onClick={() => {
              const target = workspaces.find((w) => w.id === switchWarn.id);
              if (target) void handleSwitch(target, true);
            }}
          >
            Switch to {switchWarn.name}
          </Button>
          <Button onClick={() => setSwitchWarn(null)}>Cancel</Button>
        </div>
      ) : null}

      {renames.map((offer) => (
        <output key={offer.groupId} className="ws-banner">
          <span>
            Tab group renamed from “{offer.name}” to “{offer.title}”.
          </span>
          <Button
            onClick={() =>
              void transport
                .send('workspaces.renameResolve', { groupId: offer.groupId, action: 'rename' })
                .then(() => reload())
                .catch(() => onProblem('Could not rename workspace.'))
            }
          >
            Rename workspace
          </Button>
          <Button
            onClick={() =>
              void transport
                .send('workspaces.renameResolve', { groupId: offer.groupId, action: 'unlink' })
                .then(() => reload())
                .catch(() => onProblem('Could not unlink group.'))
            }
          >
            Unlink
          </Button>
        </output>
      ))}

      <div className="ws-list">
        {loaded.failed && !loaded.value ? (
          <output className="ws-form">
            <p className="soft">Could not load your workspaces.</p>
            <Button onClick={() => void reload()}>Try again</Button>
          </output>
        ) : !loaded.value ? (
          <p className="soft" aria-busy="true">
            Loading…
          </p>
        ) : workspaces.length === 0 ? (
          <EmptyState
            message="No workspaces yet. Make one from a tag you already use."
            actionLabel="New workspace"
            onAction={() => setSub({ kind: 'new' })}
          />
        ) : (
          workspaces.map((ws, idx) => {
            const shut = folded.has(ws.id);
            const { matched } = ws.preview;
            const limit = limits[ws.id] ?? PAGE_SLICE;
            const groups: [string, typeof matched][] = ws.kinds ? byKind(matched) : [['', matched]];
            let left = limit;
            const shown = groups.flatMap(([kind, pages]) => {
              const some = pages.slice(0, left);
              left -= some.length;
              return some.length > 0 ? [{ kind, pages: some }] : [];
            });
            const openCount = matched.filter((p) => p.open).length;
            const isHere = activeWorkspace?.id === ws.id;
            const incVal = incInputs[ws.id] ?? '';
            const excVal = excInputs[ws.id] ?? '';

            const renderAdder = (kind: 'include' | 'exclude') => {
              const isInc = kind === 'include';
              const setter = isInc ? setIncInputs : setExcInputs;
              return (
                <div className="ws-adder">
                  <TagSuggest
                    kind="draft"
                    tags={options}
                    value={isInc ? incVal : excVal}
                    onChange={(v) => setter((prev) => ({ ...prev, [ws.id]: v }))}
                    onTake={(tag) => {
                      setter((prev) => ({ ...prev, [ws.id]: '' }));
                      void updateRule(ws, (cur) => ({
                        include: isInc ? [...new Set([...cur.include, tag])] : cur.include,
                        exclude: isInc ? cur.exclude : [...new Set([...cur.exclude, tag])],
                      }));
                    }}
                    used={isInc ? ws.include : ws.exclude}
                    ariaLabel={`${isInc ? 'Add a tag to' : 'Leave a tag out of'} ${ws.name}`}
                    placeholder={isInc ? 'Add tag…' : 'Leave out…'}
                  />
                </div>
              );
            };

            return (
              <section key={ws.id} className="section" data-part="section" data-space={ws.id}>
                <header className="ws-sec-head">
                  <button
                    type="button"
                    className="fold"
                    aria-expanded={!shut}
                    onClick={() =>
                      setFolded((prev) => {
                        const next = new Set(prev);
                        if (next.has(ws.id)) next.delete(ws.id);
                        else next.add(ws.id);
                        return next;
                      })
                    }
                  >
                    <Icon name="down" />
                    <span className={`face c-${ws.color}`} data-part="face">
                      {ws.emoji ?? ''}
                    </span>
                    <b>{ws.name}</b>
                    <span className="soft small">
                      {matched.length}
                      {ws.preview.truncated ? '+' : ''} {matched.length === 1 ? 'page' : 'pages'},{' '}
                      {openCount} open{isHere ? ', you are here' : ''}
                    </span>
                  </button>
                  <span className="right" />
                  {ws.steps && onSteps ? (
                    <Button
                      of={ws.steps.done === undefined ? ws.name : undefined}
                      onClick={() => onSteps(ws.id)}
                    >
                      {ws.steps.done === undefined
                        ? 'Start'
                        : `${ws.steps.done} of ${ws.steps.total} steps`}
                    </Button>
                  ) : null}
                  <Button onClick={() => void handleOpen(ws.id)}>Open as group</Button>
                  {ws.linkable.length > 0 ? (
                    <Button
                      onClick={() =>
                        void transport
                          .send('workspaces.link', { id: ws.id, groupId: ws.linkable[0]! })
                          .then(() => {
                            onSaid(`Linked the group to @${ws.name}`);
                            return reload();
                          })
                          .catch(() => onProblem('Could not link that group.'))
                      }
                    >
                      Link to workspace
                    </Button>
                  ) : null}
                  {!isHere ? (
                    <Button onClick={() => void handleSwitch(ws)}>
                      Switch{idx < 9 ? <kbd className="kbd">⌥⇧{idx + 1}</kbd> : null}
                    </Button>
                  ) : null}
                  <Button onClick={() => setSub({ kind: 'edit', ws })}>Edit</Button>
                  <Button variant="bad" onClick={() => void handleDelete(ws)}>
                    Delete
                  </Button>
                  <button
                    type="button"
                    className="icon"
                    data-part="icon-button"
                    aria-label={`More for ${ws.name}`}
                    onClick={(e) => {
                      lastMenuBtnRef.current = e.currentTarget;
                      const rect = e.currentTarget.getBoundingClientRect();
                      setMenu({ ws, x: rect.left, y: rect.bottom + 4 });
                    }}
                  >
                    <Icon name="more" />
                  </button>
                </header>

                <div className="ws-rule-line small">
                  <span>Pages tagged</span>
                  {ws.include.map((t, i) => (
                    <span key={t} className="ws-chip-pair">
                      {i > 0 ? <span className="soft">or</span> : null}
                      <Tag
                        name={t}
                        color={tagColors[t]}
                        onRemove={() =>
                          void updateRule(ws, (cur) => ({
                            include: cur.include.filter((x) => x !== t),
                            exclude: cur.exclude,
                          }))
                        }
                      />
                    </span>
                  ))}
                  {renderAdder('include')}
                  {ws.exclude.length > 0 ? <span>but not</span> : null}
                  {ws.exclude.map((t) => (
                    <Tag
                      key={t}
                      name={t}
                      color={tagColors[t]}
                      negated
                      onRemove={() =>
                        void updateRule(ws, (cur) => ({
                          include: cur.include,
                          exclude: cur.exclude.filter((x) => x !== t),
                        }))
                      }
                    />
                  ))}
                  {renderAdder('exclude')}
                </div>

                {ws.preview.conflicts.length > 0 ? (
                  <p className="small ws-warn">
                    Leave out wins over include for{' '}
                    {ws.preview.conflicts.map((c) => `#${c}`).join(', ')}.
                  </p>
                ) : null}
                {ws.preview.emptyExcludes.length > 0 ? (
                  <p className="small ws-warn">
                    No tag named {ws.preview.emptyExcludes.map((c) => `#${c}`).join(', ')}, so it
                    leaves nothing out.
                  </p>
                ) : null}
                {ws.elsewhere.length > 0 ? (
                  <p className="small soft">
                    Also open in another window:{' '}
                    {ws.elsewhere.map((e) => `${e.title} (${e.place})`).join(', ')}.
                  </p>
                ) : null}

                {!shut ? (
                  <>
                    {shown.map(({ kind, pages }) => (
                      <Fragment key={kind}>
                        {kind ? <h3 className="soft small kind">{kind}</h3> : null}
                        <ul
                          className="ws-pages"
                          aria-label={kind ? `${ws.name}, ${kind}` : ws.name}
                        >
                          {pages.map((p) => (
                            <li key={p.url} className="row" data-part="row">
                              <span className="what">
                                <b dir="auto">{p.title}</b>
                                <small>{p.open ? 'open' : 'saved'}</small>
                              </span>
                              {/* Omit repeating the single tag on every row when include.length === 1. */}
                              {ws.include.length > 1 ? (
                                <span className="soft small">{ws.include.length} tags</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </Fragment>
                    ))}
                    {matched.length === 0 || ws.preview.bumped.length > 0 ? (
                      <ul
                        className="ws-pages"
                        aria-label={matched.length === 0 ? ws.name : `Left out of ${ws.name}`}
                      >
                        {matched.length === 0 ? (
                          <li className="soft small ws-empty-line">
                            {ws.include.length > 0
                              ? 'No page has these tags yet.'
                              : 'Add a tag above to fill this workspace.'}
                          </li>
                        ) : null}
                        {ws.preview.bumped.map((b) => (
                          <li key={`bump:${b.url}`} className="row ws-bumped" data-part="row">
                            <span className="what">
                              <b dir="auto">{b.title}</b>
                              <small>
                                Left out because of {b.because.map((x) => `#${x}`).join(', ')}
                              </small>
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {matched.length > limit ? (
                      <Button
                        onClick={() =>
                          setLimits((prev) => ({
                            ...prev,
                            [ws.id]: (prev[ws.id] ?? PAGE_SLICE) + PAGE_SLICE,
                          }))
                        }
                      >
                        Show more ({matched.length - limit} remaining)
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </section>
            );
          })
        )}
      </div>

      <Menu
        open={menu !== null}
        anchorRect={menu ? { left: menu.x, top: menu.y, width: 1, height: 1 } : undefined}
        items={menuItems}
        onClose={() => {
          setMenu(null);
          lastMenuBtnRef.current?.focus();
        }}
      />
    </div>
  );
}
