import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TagRow, TagSuggestionItem } from '../../../background/messages.tags';
import type { TabListItem } from '../../../domain/tabs/list';
import { sameTag } from '../../../domain/tags/match';
import type { PaletteTransport } from '../../runtime-client';
import { Icon } from '../icons';
import { Button, EmptyState, Menu, type MenuItem, Tag } from '../parts';
import { useLoad } from '../use-rpc';
import { SuggestedTagsPanel } from './SuggestedTagsPanel';
import { TagChangePanel } from './TagChangePanel';
import { TagEditorScreen } from './TagEditorScreen';
import './tags.css';

const PAGE_SLICE = 50;

type TagsSub =
  | { kind: 'none' }
  | { kind: 'new' }
  | { kind: 'edit'; tag: TagRow }
  | { kind: 'rename'; tag: TagRow }
  | { kind: 'delete'; tag: TagRow };

interface TagsScreenProps {
  transport: PaletteTransport;
  onGoWorkspaces: () => void;
  onSaid: (text: string) => void;
  onProblem: (text: string) => void;
}

const lastSegment = (name: string) => {
  const parts = name.split('/');
  return parts[parts.length - 1] || name;
};

/**
 * Tags view (`tags-p7xl`, `tags-8jfy`, `tags-54nb`): tag tree with nested tags, counts,
 * search, collapse/expand all, only-this-tag filter, drag-drop single or selected pages onto
 * a tag, local suggested tags, rename/merge/delete preview, emoji editor, and Undo.
 */
export function TagsScreen({ transport, onGoWorkspaces, onSaid, onProblem }: TagsScreenProps) {
  const [query, setQuery] = useState('');
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [onlyThis, setOnlyThis] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragIds, setDragIds] = useState<string[]>([]);
  const [dropTag, setDropTag] = useState<string | undefined>();
  const [showSuggest, setShowSuggest] = useState(false);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [sub, setSub] = useState<TagsSub>({ kind: 'none' });
  const [menu, setMenu] = useState<{ tag: TagRow; x: number; y: number } | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const wasSubRef = useRef(false);
  const lastMenuBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (sub.kind !== 'none') {
      wasSubRef.current = true;
    } else if (wasSubRef.current) {
      wasSubRef.current = false;
      searchRef.current?.focus();
    }
  }, [sub.kind]);

  const treeLoaded = useLoad(transport, 'tags.tree', ['saved', 'sites', 'settings', 'history'], {});
  const listLoaded = useLoad(transport, 'tabs.list', ['tabs', 'saved', 'sites', 'history'], {
    savedLimit: 500,
  });
  const wsLoaded = useLoad(transport, 'workspaces.list', ['saved', 'history'], {});
  const sugLoaded = useLoad(transport, 'tags.suggestions', ['tabs', 'saved', 'sites'], {});

  const rows: TagRow[] = useMemo(() => treeLoaded.value?.rows ?? [], [treeLoaded.value]);
  const tagColors = listLoaded.value?.tagColors ?? {};
  const allPages = useMemo<TabListItem[]>(() => {
    const o = listLoaded.value?.open ?? [];
    const s = listLoaded.value?.saved ?? [];
    return [...o, ...s];
  }, [listLoaded.value]);
  const suggestions = useMemo<TagSuggestionItem[]>(
    () => sugLoaded.value?.items ?? [],
    [sugLoaded.value]
  );
  const workspaces = useMemo(() => wsLoaded.value?.workspaces ?? [], [wsLoaded.value]);

  const reloadAll = useCallback(async () => {
    await Promise.all([treeLoaded.load(), listLoaded.load(), wsLoaded.load(), sugLoaded.load()]);
  }, [listLoaded, sugLoaded, treeLoaded, wsLoaded]);

  // Prune stale selections when pages disappear.
  useEffect(() => {
    if (!listLoaded.value) return;
    const live = new Set(allPages.map((p) => p.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => live.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [allPages, listLoaded.value]);

  const q = query.trim().toLowerCase().replace(/^#/, '');
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const haystackById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of allPages) m.set(p.id, `${p.title} ${p.site} ${p.url}`.toLowerCase());
    return m;
  }, [allPages]);

  const workspacesByTag = useMemo(() => {
    const map = new Map<string, typeof workspaces>();
    for (const r of rows) {
      const hits = workspaces.filter((w) => w.include.some((term) => sameTag(term, r.name)));
      if (hits.length > 0) map.set(r.name.toLowerCase(), hits);
    }
    return map;
  }, [rows, workspaces]);

  const pagesByTag = useMemo(() => {
    const exactIndex = new Map<string, TabListItem[]>();
    const subtreeIndex = new Map<string, TabListItem[]>();
    for (const p of allPages) {
      const seenSub = new Set<string>();
      const seenExact = new Set<string>();
      for (const raw of p.tags) {
        const lower = raw.toLowerCase();
        if (!seenExact.has(lower)) {
          seenExact.add(lower);
          const list = exactIndex.get(lower);
          if (list) list.push(p);
          else exactIndex.set(lower, [p]);
        }
        let slash = lower.indexOf('/');
        let prefix = slash === -1 ? lower : lower.slice(0, slash);
        while (true) {
          if (!seenSub.has(prefix)) {
            seenSub.add(prefix);
            const list = subtreeIndex.get(prefix);
            if (list) list.push(p);
            else subtreeIndex.set(prefix, [p]);
          }
          if (slash === -1) break;
          slash = lower.indexOf('/', slash + 1);
          prefix = slash === -1 ? lower : lower.slice(0, slash);
        }
      }
    }
    const map = new Map<string, TabListItem[]>();
    for (const r of rows) {
      const k = r.name.toLowerCase();
      const base = (onlyThis.has(k) ? exactIndex.get(k) : subtreeIndex.get(k)) ?? [];
      if (!q || k.includes(q)) {
        map.set(k, base);
      } else {
        map.set(
          k,
          base.filter((p) => haystackById.get(p.id)?.includes(q) ?? false)
        );
      }
    }
    return map;
  }, [allPages, haystackById, onlyThis, q, rows]);

  const visibleRows = useMemo(() => {
    const foldedPrefixes: string[] = [];
    const out: TagRow[] = [];
    for (const r of rows) {
      const key = r.name.toLowerCase();
      if (!q && foldedPrefixes.some((p) => key.startsWith(`${p}/`))) continue;
      if (!q && folded.has(key)) foldedPrefixes.push(key);
      if (q) {
        const nameHit = key.includes(q);
        const pageHit = (pagesByTag.get(key)?.length ?? 0) > 0;
        if (!nameHit && !pageHit) continue;
      }
      out.push(r);
    }
    return out;
  }, [folded, pagesByTag, q, rows]);

  const untaggedPages = useMemo(
    () =>
      allPages.filter(
        (p) =>
          p.open &&
          !p.pinned &&
          p.tags.length === 0 &&
          (!q || `${p.title} ${p.site} ${p.url}`.toLowerCase().includes(q))
      ),
    [allPages, q]
  );

  const toggleFold = (name: string) => {
    const k = name.toLowerCase();
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const toggleAllFolds = () => {
    if (folded.size > 0) setFolded(new Set());
    else setFolded(new Set(rows.map((r) => r.name.toLowerCase())));
  };

  const pagesForRow = (row: TagRow): TabListItem[] => pagesByTag.get(row.name.toLowerCase()) ?? [];

  const assignTagToIds = async (tagName: string, ids: readonly string[]) => {
    const targetPages = allPages.filter((p) => ids.includes(p.id));
    if (targetPages.length === 0) return;
    try {
      await transport.send('tabs.toggleTag', {
        pages: targetPages.map((p) => ({ url: p.url, title: p.title })),
        tag: tagName,
        remove: false,
      });
      setSelectedIds([]);
      onSaid(
        `Added #${tagName} to ${targetPages.length} ${targetPages.length === 1 ? 'page' : 'pages'}.`
      );
      await reloadAll();
    } catch {
      onProblem('Could not tag those pages.');
    }
  };

  const togglePageSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const renderPageRow = (p: TabListItem, tagName?: string) => {
    const selected = selectedSet.has(p.id);
    return (
      <li
        key={p.id}
        className={`row${selected ? ' picked' : ''}`}
        data-part="row"
        draggable
        onDragStart={() => setDragIds(selected && selectedIds.length > 1 ? selectedIds : [p.id])}
        onDragEnd={() => {
          setDragIds([]);
          setDropTag(undefined);
        }}
      >
        <button
          type="button"
          className="tags-pick what"
          aria-pressed={selected}
          onClick={(e) => {
            e.stopPropagation();
            togglePageSelect(p.id);
          }}
        >
          <b dir="auto">{p.title}</b>
          <small>{p.site}</small>
        </button>
        {tagName ? (
          <button
            type="button"
            className="icon"
            data-part="icon-button"
            aria-label={`Remove #${tagName} from ${p.title}`}
            onClick={(e) => {
              e.stopPropagation();
              void removeTagFromPage(p, tagName);
            }}
          >
            <Icon name="x" />
          </button>
        ) : null}
      </li>
    );
  };

  const removeTagFromPage = async (page: TabListItem, tagName: string) => {
    try {
      await transport.send('tabs.toggleTag', {
        pages: [{ url: page.url, title: page.title }],
        tag: tagName,
        remove: true,
      });
      onSaid(`Took #${tagName} off “${page.title}”.`);
      await reloadAll();
    } catch {
      onProblem('Could not remove that tag.');
    }
  };

  const handleAddSuggestion = async (it: TagSuggestionItem) => {
    setSuggestBusy(true);
    try {
      await transport.send('tabs.toggleTag', {
        pages: [{ url: it.url, title: it.title }],
        tag: it.tag,
        remove: false,
      });
      onSaid(`Put #${it.tag} on “${it.title}”.`);
      await reloadAll();
    } catch {
      onProblem('Could not add that tag.');
    } finally {
      setSuggestBusy(false);
    }
  };

  const handleRefuseSuggestion = async (it: TagSuggestionItem) => {
    setSuggestBusy(true);
    try {
      await transport.send('tags.refuseSuggestion', { key: it.key, url: it.url });
      await sugLoaded.load();
    } catch {
      onProblem('Could not dismiss that suggestion.');
    } finally {
      setSuggestBusy(false);
    }
  };

  const handleAddAllSuggestions = async () => {
    if (suggestions.length === 0) return;
    setSuggestBusy(true);
    let added = 0;
    try {
      for (const it of suggestions) {
        await transport.send('tabs.toggleTag', {
          pages: [{ url: it.url, title: it.title }],
          tag: it.tag,
          remove: false,
        });
        added += 1;
      }
      onSaid(`Tagged ${added} ${added === 1 ? 'page' : 'pages'}.`);
    } catch {
      onProblem(
        added > 0
          ? `Added ${added} of ${suggestions.length}, then hit an error.`
          : 'Could not add all suggestions.'
      );
    } finally {
      if (added > 0) await reloadAll();
      setSuggestBusy(false);
    }
  };

  const menuItems: MenuItem[] = menu
    ? [
        {
          id: 'open',
          label: 'Open all',
          onSelect: () => {
            const list = pagesForRow(menu.tag);
            if (list.length === 0) return;
            void (async () => {
              let failed = 0;
              for (const p of list) {
                try {
                  await transport.send('results.open', {
                    target:
                      p.open && p.tabId !== undefined
                        ? { kind: 'tab', tabId: p.tabId }
                        : { kind: 'archive', key: p.key },
                  });
                } catch {
                  failed += 1;
                }
              }
              if (failed > 0) {
                onProblem(
                  `Opened ${list.length - failed} of ${list.length} pages; ${failed} failed.`
                );
              }
            })();
          },
        },
        {
          id: 'select',
          label: 'Select all',
          onSelect: () => setSelectedIds(pagesForRow(menu.tag).map((p) => p.id)),
        },
        {
          id: 'group',
          label: 'Make a tab group',
          onSelect: () => {
            const tabIds = pagesForRow(menu.tag)
              .filter((p) => p.open && p.tabId !== undefined)
              .map((p) => p.tabId as number);
            if (tabIds.length === 0) return;
            void transport
              .send('tabs.group', { tabIds, title: menu.tag.name, color: menu.tag.color })
              .then((r) => {
                onSaid(r.summary);
                return reloadAll();
              })
              .catch(() => onProblem('Could not group tabs.'));
          },
        },
        {
          id: 'sleep',
          label: 'Suspend all',
          onSelect: () => {
            const tabIds = pagesForRow(menu.tag)
              .filter((p) => p.open && !p.active && p.tabId !== undefined)
              .map((p) => p.tabId as number);
            if (tabIds.length === 0) return;
            void transport
              .send('tabs.suspend', { tabIds })
              .then((r) => {
                onSaid(r.summary);
                return reloadAll();
              })
              .catch(() => onProblem('Could not suspend tabs.'));
          },
        },
        { id: 'edit', label: 'Edit tag', onSelect: () => setSub({ kind: 'edit', tag: menu.tag }) },
        {
          id: 'rename',
          label: 'Rename / move tag',
          onSelect: () => setSub({ kind: 'rename', tag: menu.tag }),
        },
        {
          id: 'delete',
          label: 'Delete tag',
          danger: true,
          onSelect: () => setSub({ kind: 'delete', tag: menu.tag }),
        },
      ]
    : [];

  if (sub.kind === 'new') {
    return (
      <TagEditorScreen
        transport={transport}
        allTags={rows}
        onBack={() => setSub({ kind: 'none' })}
        onDone={(s) => {
          setSub({ kind: 'none' });
          onSaid(s);
          void reloadAll();
        }}
      />
    );
  }
  if (sub.kind === 'edit') {
    return (
      <TagEditorScreen
        transport={transport}
        existing={sub.tag}
        allTags={rows}
        onBack={() => setSub({ kind: 'none' })}
        onDone={(s) => {
          setSub({ kind: 'none' });
          onSaid(s);
          void reloadAll();
        }}
      />
    );
  }
  if (sub.kind === 'rename' || sub.kind === 'delete') {
    return (
      <TagChangePanel
        transport={transport}
        mode={sub.kind}
        tag={sub.tag}
        onBack={() => setSub({ kind: 'none' })}
        onDone={(s) => {
          setSub({ kind: 'none' });
          onSaid(s);
          void reloadAll();
        }}
      />
    );
  }

  return (
    <div className="tags-shell">
      <div className="tags-tools">
        <div className="tags-line">
          <div className="field" data-part="field">
            <Icon name="search" />
            <input
              ref={searchRef}
              data-part="search-input"
              type="text"
              aria-label="Search tags and pages"
              placeholder="Search tags and pages"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Button aria-pressed={showSuggest} onClick={() => setShowSuggest((v) => !v)}>
            Suggest tags{suggestions.length > 0 ? ` (${suggestions.length})` : ''}
          </Button>
          <Button variant="go" onClick={() => setSub({ kind: 'new' })}>
            New tag
          </Button>
        </div>

        <div className="tags-line small">
          <strong>
            {rows.length} {rows.length === 1 ? 'tag' : 'tags'}
          </strong>
          {treeLoaded.value?.undo ? (
            <button
              type="button"
              className="link"
              data-part="link"
              onClick={() =>
                void transport
                  .send('tags.undo', {})
                  .then((r) => {
                    onSaid(r.summary);
                    return reloadAll();
                  })
                  .catch(() => onProblem('Could not undo that tag change.'))
              }
            >
              Undo
            </button>
          ) : null}
          {treeLoaded.value?.finishing ? (
            <span className="soft">Finishing the last change…</span>
          ) : null}
          <span className="right" />
          {rows.length > 0 ? (
            <button type="button" className="link" data-part="link" onClick={toggleAllFolds}>
              {folded.size > 0 ? 'Open all sections' : 'Close all sections'}
            </button>
          ) : null}
        </div>
      </div>

      {showSuggest ? (
        <SuggestedTagsPanel
          items={suggestions}
          tagColors={tagColors}
          busy={suggestBusy}
          onAdd={(it) => void handleAddSuggestion(it)}
          onRefuse={(it) => void handleRefuseSuggestion(it)}
          onAddAll={() => void handleAddAllSuggestions()}
        />
      ) : null}

      <section className="tags-list" aria-label="Pages by tag">
        {listLoaded.failed && !listLoaded.value ? (
          <output className="tags-form">
            <p className="soft">Could not load your pages.</p>
            <Button onClick={() => void reloadAll()}>Try again</Button>
          </output>
        ) : null}
        {treeLoaded.failed && !treeLoaded.value ? (
          <output className="tags-form">
            <p className="soft">Could not load your tags.</p>
            <Button onClick={() => void reloadAll()}>Try again</Button>
          </output>
        ) : !treeLoaded.value ? (
          <p className="soft" aria-busy="true">
            Loading…
          </p>
        ) : (
          <>
            {visibleRows.map((row) => {
              const key = row.name.toLowerCase();
              const shut = !q && folded.has(key);
              const matched = pagesForRow(row);
              let openCount = 0;
              let asleepCount = 0;
              let savedCount = 0;
              for (const p of matched) {
                if (!p.open) savedCount += 1;
                else if (p.asleep) asleepCount += 1;
                else openCount += 1;
              }
              const limit = limits[key] ?? PAGE_SLICE;
              const shownPages = matched.slice(0, limit);
              const inSpaces = workspacesByTag.get(key) ?? [];
              const isDrop = dropTag === row.name;

              return (
                <section
                  key={row.name}
                  className={`section${row.depth > 0 ? ' nest' : ''}${isDrop ? ' drop-over' : ''}`}
                  data-part="section"
                  data-tag={row.name}
                  aria-label={row.name}
                  onDragOver={(e) => {
                    if (dragIds.length === 0) return;
                    e.preventDefault();
                    setDropTag(row.name);
                  }}
                  onDragLeave={() => setDropTag((prev) => (prev === row.name ? undefined : prev))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropTag(undefined);
                    if (dragIds.length > 0) {
                      void assignTagToIds(row.name, dragIds);
                      setDragIds([]);
                    }
                  }}
                >
                  <header className="tags-sec-head">
                    <button
                      type="button"
                      className="fold"
                      aria-expanded={!shut}
                      aria-label={`Show tags under ${row.name}`}
                      onClick={() => toggleFold(row.name)}
                    >
                      <Icon name="down" />
                      <span title={`#${row.name}`}>
                        <Tag name={lastSegment(row.name)} color={row.color} emoji={row.emoji} />
                      </span>
                      <span className="soft small">
                        {row.count} {row.count === 1 ? 'page' : 'pages'}
                      </span>
                    </button>
                    {openCount > 0 ? <span className="badge">{openCount} open</span> : null}
                    {asleepCount > 0 ? (
                      <span className="badge">{asleepCount} suspended</span>
                    ) : null}
                    {savedCount > 0 ? <span className="badge">{savedCount} saved</span> : null}
                    {row.hasChildren ? (
                      <button
                        type="button"
                        className="link small"
                        data-part="link"
                        aria-pressed={onlyThis.has(key)}
                        onClick={() =>
                          setOnlyThis((prev) => {
                            const next = new Set(prev);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                      >
                        only this tag
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="icon"
                      data-part="icon-button"
                      aria-label={`More for #${row.name}`}
                      onClick={(e) => {
                        lastMenuBtnRef.current = e.currentTarget;
                        const rect = e.currentTarget.getBoundingClientRect();
                        setMenu({ tag: row, x: rect.left, y: rect.bottom + 4 });
                      }}
                    >
                      <Icon name="more" />
                    </button>
                  </header>

                  {!shut ? (
                    <>
                      {row.about ? <p className="about soft small">{row.about}</p> : null}
                      {inSpaces.length > 0 ? (
                        <p className="about soft small">
                          In{' '}
                          {inSpaces.map((w, i) => (
                            <span key={w.id}>
                              {i > 0 ? ', ' : ''}
                              <button
                                type="button"
                                className="link"
                                data-part="link"
                                onClick={onGoWorkspaces}
                              >
                                {w.name}
                              </button>
                            </span>
                          ))}
                        </p>
                      ) : null}
                      <div className="tags-inline-actions small">
                        <button
                          type="button"
                          className="link"
                          data-part="link"
                          onClick={() => setSub({ kind: 'rename', tag: row })}
                        >
                          Rename {row.name}
                        </button>
                        <button
                          type="button"
                          className="link bad"
                          data-part="link"
                          onClick={() => setSub({ kind: 'delete', tag: row })}
                        >
                          Delete {row.name}
                        </button>
                      </div>
                      <ul className="tags-pages">
                        {shownPages.length === 0 ? (
                          <li className="soft small tags-empty-line">
                            Nothing has this tag yet. Drag a page here.
                          </li>
                        ) : (
                          shownPages.map((p) => renderPageRow(p, row.name))
                        )}
                      </ul>
                      {matched.length > limit ? (
                        <Button
                          onClick={() =>
                            setLimits((prev) => ({ ...prev, [key]: limit + PAGE_SLICE }))
                          }
                        >
                          Show more ({matched.length - limit} remaining)
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </section>
              );
            })}

            {untaggedPages.length > 0 ? (
              <section className="section" data-part="section" aria-label="Not tagged yet">
                <header className="tags-sec-head">
                  <b>Not tagged yet</b>
                  <span className="soft small">
                    {untaggedPages.length} {untaggedPages.length === 1 ? 'page' : 'pages'}. Drag
                    them onto a tag.
                  </span>
                </header>
                <ul className="tags-pages">
                  {untaggedPages.slice(0, PAGE_SLICE).map((p) => renderPageRow(p))}
                </ul>
              </section>
            ) : null}

            {visibleRows.length === 0 && untaggedPages.length === 0 ? (
              <EmptyState
                message={q ? 'Nothing matches.' : 'No tags yet.'}
                actionLabel={q ? undefined : 'New tag'}
                onAction={q ? undefined : () => setSub({ kind: 'new' })}
              />
            ) : null}
          </>
        )}
      </section>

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
