import type { TagColor } from '../../../domain/db';
import type { TabListFilter } from '../../../domain/tabs/list';
import { Tag } from '../parts';
import { FILTER_LABELS, FULL_FILTER_KEYS } from './helpers';

export interface FullTabsSidebarProps {
  filter: TabListFilter;
  onFilter: (f: TabListFilter) => void;
  counts: Record<TabListFilter, number>;
  includeSaved: boolean;
  onIncludeSaved: (on: boolean) => void;
  workspaces: ReadonlyArray<{ id: string; name: string; color?: TagColor; count: number }>;
  activeWorkspaceId?: string;
  onWorkspace: (id: string | undefined) => void;
  tags: ReadonlyArray<{ name: string; color?: TagColor; count: number }>;
  includedTag?: string;
  excludedTags: readonly string[];
  onTagClick: (name: string) => void;
}

/**
 * Two-column full-page facet sidebar (`tags-257v`): Show filters, Saved toggle, Workspaces,
 * and Tags (click once to include, again to leave out, third time to clear).
 */
export function FullTabsSidebar({
  filter,
  onFilter,
  counts,
  includeSaved,
  onIncludeSaved,
  workspaces,
  activeWorkspaceId,
  onWorkspace,
  tags,
  includedTag,
  excludedTags,
  onTagClick,
}: FullTabsSidebarProps) {
  return (
    <aside className="facets" data-part="filters" aria-label="Filters">
      <h3>Show</h3>
      <fieldset aria-label="Show">
        {FULL_FILTER_KEYS.filter(
          (k) =>
            k === filter ||
            (k !== 'finished' && ((k !== 'snoozed' && k !== 'quotes') || counts[k] > 0))
        ).map((k) => (
          <button
            key={k}
            type="button"
            className="facet"
            data-part="filter"
            aria-pressed={filter === k}
            onClick={() => onFilter(k)}
          >
            <span>{FILTER_LABELS[k]}</span>
            <span className="n">{counts[k]}</span>
          </button>
        ))}
      </fieldset>

      <label className="facet-toggle">
        <span>Saved pages too</span>
        <input
          type="checkbox"
          className="cb"
          data-part="checkbox"
          checked={includeSaved}
          onChange={(e) => onIncludeSaved(e.target.checked)}
        />
      </label>

      {workspaces.length > 0 ? (
        <>
          <h3>Workspaces</h3>
          <fieldset aria-label="Workspaces">
            {workspaces.map((ws) => (
              <button
                key={ws.id}
                type="button"
                className="facet"
                data-part="filter"
                aria-pressed={activeWorkspaceId === ws.id}
                onClick={() => onWorkspace(activeWorkspaceId === ws.id ? undefined : ws.id)}
              >
                <span>{ws.name}</span>
                <span className="n">{ws.count}</span>
              </button>
            ))}
          </fieldset>
        </>
      ) : null}

      {tags.length > 0 ? (
        <>
          <h3>Tags</h3>
          <fieldset aria-label="Tags">
            {tags.map((t) => {
              const inc = includedTag === t.name;
              const exc = excludedTags.includes(t.name);
              return (
                <button
                  key={t.name}
                  type="button"
                  className="facet"
                  data-part="filter"
                  aria-pressed={inc || exc}
                  title={
                    exc
                      ? 'Click to clear'
                      : inc
                        ? 'Click again to leave it out'
                        : `Show only ${t.name}`
                  }
                  onClick={() => onTagClick(t.name)}
                >
                  <Tag name={t.name} color={t.color} size="sm" negated={exc} />
                  <span className="n">{t.count}</span>
                </button>
              );
            })}
          </fieldset>
        </>
      ) : null}
    </aside>
  );
}
