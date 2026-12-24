import { Command } from 'cmdk';
import { useState } from 'react';
import type { ResultTarget } from '../background/messages';
import type { TagColor } from '../domain/db';
import type { RankedResult } from '../domain/palette';
import { termName } from '../domain/tags/match';
import { colorForName } from '../domain/tags/names';
import { formatShelvesIn } from './shelf-format';
import { chipProps } from './TagChip';
import { WorkTitle } from './work-chip';

export function resultTitle(result: RankedResult): string {
  if (result.kind === 'tab') return result.tab.title || result.tab.url || 'Untitled tab';
  if (result.kind === 'archive') return result.page.title || result.page.url;
  return result.workspace.name;
}

export function resultUrl(result: RankedResult): string | undefined {
  if (result.kind === 'tab') return result.tab.url;
  if (result.kind === 'archive') return result.page.url;
  return undefined;
}

export function resultTarget(result: RankedResult): ResultTarget | undefined {
  if (result.kind === 'tab') return { kind: 'tab', tabId: result.tab.id };
  if (result.kind === 'archive') return { kind: 'archive', key: result.page.key };
  return undefined;
}

export function resultAge(result: RankedResult, now = Date.now()): string {
  const at =
    result.kind === 'tab'
      ? result.tab.lastAccessed
      : result.kind === 'archive'
        ? result.page.updatedAt
        : undefined;
  if (!at) return '';
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function resultDomId(key: string): string {
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `tagged-result-${(hash >>> 0).toString(36)}`;
}

function domainOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function Favicon({ result }: { result: RankedResult }) {
  const src = result.kind === 'tab' ? result.tab.favIconUrl : undefined;
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined);
  const failed = src !== undefined && failedSrc === src;
  const letter = (resultTitle(result).trim()[0] || 'T').toUpperCase();
  if (!src || failed)
    return (
      <span className="tagged-favicon-fallback" aria-hidden="true">
        {letter}
      </span>
    );
  return (
    <img
      className="tagged-favicon"
      src={src}
      alt=""
      width={18}
      height={18}
      onError={() => setFailedSrc(src)}
    />
  );
}

interface ResultRowProps {
  result: RankedResult;
  active: boolean;
  picked: boolean;
  tagColors: Record<string, TagColor>;
  /** The worker's clock for the Shelf badge; the page's own clock when absent. */
  now?: number;
  /** "This window", "Window 2"…; a tab's row says nothing of its window without it. */
  windowName?: string;
  onActivate(): void;
  onOpen(newTab: boolean): void;
  onToggle(): void;
  onActions(): void;
}

export function ResultRow({
  result,
  active,
  picked,
  tagColors,
  now,
  windowName = 'Window',
  onActivate,
  onOpen,
  onToggle,
  onActions,
}: ResultRowProps) {
  const title = resultTitle(result);
  const url = resultUrl(result);
  const domain = domainOf(url);
  const showDomain = domain.length > 0 && !title.toLowerCase().includes(domain.toLowerCase());
  const tags = result.kind === 'workspace' ? result.workspace.tags : result.tagNames;
  const isWorkspace = result.kind === 'workspace';
  return (
    <div
      className="prow tagged-result-row"
      data-active={active}
      data-picked={picked}
      data-result-key={result.key}
    >
      <Command.Item asChild value={result.key} onSelect={() => onOpen(false)}>
        <div
          id={resultDomId(result.key)}
          role="option"
          tabIndex={-1}
          aria-label={isWorkspace ? `Workspace ${title}` : title}
          aria-selected={picked}
          className="tagged-result-main"
          onMouseDown={(event) => event.preventDefault()}
          onPointerMove={onActivate}
          onClickCapture={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) {
              event.preventDefault();
              event.stopPropagation();
              onActivate();
              onToggle();
            }
          }}
        >
          {/* Room for the selection box, which is its own control and not part of the row. */}
          <span className="tagged-pick-space" aria-hidden="true" />
          <Favicon result={result} />
          <span className="tagged-result-copy">
            <span className="tagged-result-title">
              {result.kind === 'tab' && result.tab.pinned ? <span title="Pinned">📌</span> : null}
              {result.kind === 'tab' && result.tab.suspended ? (
                <span title="Suspended">◌</span>
              ) : null}
              {result.kind !== 'workspace' && result.work ? (
                <WorkTitle work={result.work} />
              ) : (
                title
              )}
            </span>
            <span className="tagged-result-meta">
              {result.kind === 'tab'
                ? windowName
                : result.kind === 'archive'
                  ? 'Saved'
                  : 'Workspace'}
              {showDomain ? ` · ${domain}` : ''}
              {result.kind === 'tab' && result.archived ? ' · also saved' : ''}
              {result.kind === 'archive' && result.shelved ? ' · Shelved' : ''}
              {result.kind !== 'workspace' && result.work?.live?.checksOnGithub
                ? ' · Checks: open on GitHub'
                : ''}
            </span>
          </span>
          <span className="tagged-result-tags">
            {tags.slice(0, 3).map((tag) => {
              const chip = chipProps(tag);
              return (
                <span
                  key={tag}
                  className={`tg tg-${tagColors[termName(tag)] ?? colorForName(termName(tag))} tagged-tag`}
                  title={chip.title}
                >
                  {chip.text}
                </span>
              );
            })}
            {tags.length > 3 ? <span className="tagged-more-tags">+{tags.length - 3}</span> : null}
          </span>
          {result.kind === 'tab' && result.tab.shelvesAt !== undefined ? (
            <span
              className="badge badge-xs badge-soft badge-warning gap-1 tagged-shelf-warning"
              title="Shelf will bookmark and close this tab when it stays idle"
            >
              <span aria-hidden="true">⏳</span>{' '}
              {formatShelvesIn(result.tab.shelvesAt - (now ?? Date.now()))}
            </span>
          ) : null}
          {result.kind === 'tab' && result.tab.openedFrom ? (
            <span className="tagged-muted">opened from {result.tab.openedFrom}</span>
          ) : null}
          {result.kind === 'tab' && result.tab.duplicate ? (
            <span
              className="badge badge-xs badge-soft badge-info gap-1 tagged-dup"
              title="Another open tab has this same page (Duplicates setting: flag only). Filter with is:dup."
            >
              dup
            </span>
          ) : null}
          {result.kind === 'tab' && result.tab.flagged ? (
            <span
              className="badge badge-xs badge-soft badge-warning gap-1 tagged-flagged"
              title="Tagged flagged this tab as heavy (memory or tab limit). Filter with is:flagged."
            >
              heavy
            </span>
          ) : null}
          <span className="tagged-result-age">{resultAge(result)}</span>
        </div>
      </Command.Item>
      {/* A selected workspace has no bulk action, so it gets a box only to be unpicked again. */}
      {!isWorkspace || picked ? (
        <label
          className="tagged-check"
          // For the pointer. A screen reader hears `aria-selected` on the option, and picks with
          // Shift+arrows: a listbox holds options and groups, not a checkbox of its own.
          aria-hidden="true"
          // The keyboard stays in the search box.
          onMouseDown={(event) => event.preventDefault()}
          onPointerMove={onActivate}
        >
          <input
            type="checkbox"
            className="tagged-pick"
            aria-label={`Select ${title}`}
            tabIndex={-1}
            checked={picked}
            onChange={onToggle}
          />
        </label>
      ) : null}
      {!isWorkspace ? (
        <button
          type="button"
          className="tagged-row-action"
          aria-label={`Actions for ${title}`}
          title="Actions (⌘K)"
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            onActivate();
            onActions();
          }}
        >
          ⋯
        </button>
      ) : null}
    </div>
  );
}
