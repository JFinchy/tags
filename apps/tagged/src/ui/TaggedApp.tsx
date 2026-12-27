import { Command } from 'cmdk';
import {
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { MessageMap, PopoverTagTarget } from '../background/messages';
import type { PaletteCommandId, PaletteCommandItem } from '../domain/commands';
import { parseOpenThreadId, parseOpenWorkspaceId } from '../domain/commands';
import type { TagColor } from '../domain/db';
import { copiedUrl, formatMarkdownLinks } from '../domain/markdown';
import type { RankedResult } from '../domain/palette';
import { backspaceTarget, type CommitResult, commit, commitOnKey } from '../domain/palette/parse';
import { looksLikeRequest } from '../domain/request/intent';
import { mergeMeaning } from '../domain/search/merge';
import { colorForName, normaliseTagName } from '../domain/tags/names';
import type { Elsewhere } from '../domain/workspaces/open';
import { PerformanceChip } from './PerformanceChip';
import { ResultRow, resultDomId, resultTarget, resultTitle, resultUrl } from './palette-results';
import { DO_ROW_ID, DoRow, RequestPanel } from './RequestPanel';
import { getDefaultExtensionTransport, type PaletteTransport } from './runtime-client';
import { TagEditor } from './tag-editor';
import { completionAtCursor, usePaletteQuery } from './usePaletteQuery';
import '../../assets/tailwind.css';
import './palette.css';
import { useClickGuard } from './useClickGuard';
import { useFitInWindow } from './useFitInWindow';
import { useFocusGuard } from './useFocusGuard';
import { useWindowNames } from './useWindowNames';

export type PaletteSurface = 'full-tab' | 'popup' | 'popover';
export interface TextClipboard {
  writeText(text: string): Promise<void>;
}

function execCommandCopy(text: string): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
  const host = document.body ?? document.documentElement;
  if (!host) return false;
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('aria-hidden', 'true');
  textarea.tabIndex = -1;
  textarea.style.cssText =
    'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none';
  host.append(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }
}

export const defaultClipboard: TextClipboard = {
  async writeText(text) {
    let primaryError: unknown;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        primaryError = error;
      }
    }
    if (execCommandCopy(text)) return;
    throw primaryError instanceof Error
      ? primaryError
      : new Error('Clipboard access is unavailable');
  },
};

interface TaggedAppProps {
  title?: string;
  surface?: PaletteSurface;
  transport?: PaletteTransport;
  clipboard?: TextClipboard;
  /** Text to start with (the Find view's `#search?q=`). Read once, at mount. */
  initialQuery?: string;
}

type Panel = 'results' | 'actions' | 'tags' | 'snooze' | 'request';
type ActionId =
  | 'open'
  | 'new-tab'
  | 'beside'
  | 'replace'
  | 'copy'
  | 'copy-markdown'
  | 'stash'
  | 'suspend'
  | 'snooze'
  | 'tags'
  | 'reading'
  | 'reading-close';

/** What a snooze acts on: open tabs picked in the list, or the palette's own tab or its group. */
type SnoozeTarget =
  | { kind: 'tabs'; tabIds: number[]; label: string }
  | { kind: 'scope'; scope: 'tab' | 'group'; label: string };
type SnoozePresetItem = MessageMap['snooze.presets']['result']['presets'][number];
type PaletteMode = 'all' | 'commands' | 'workspaces' | 'dev';
type DevItem = MessageMap['dev.list']['result']['items'][number];
const devKey = (item: DevItem) => `dev:${item.kind}:${item.id}`;
type ActionItem = { id: ActionId; label: string; hint?: string };
type ResultGroup = { kind: 'tab' | 'archive' | 'workspace'; label: string; items: RankedResult[] };

const modeOf = (input: string): PaletteMode => {
  if (input.startsWith('>')) return 'commands';
  if (input.startsWith('@')) return 'workspaces';
  if (input.startsWith('!')) return 'dev';
  return 'all';
};

const isCopyableLink = (result: RankedResult): boolean =>
  result.kind !== 'workspace' && Boolean(resultUrl(result)?.trim());

/** The addresses among `results`, in their order, each once. Workspaces have none. */
const copyUrls = (results: readonly RankedResult[]): string[] => [
  ...new Set(results.filter(isCopyableLink).map((r) => copiedUrl(resultUrl(r) as string))),
];
const copyUrlLabel = (count: number) => (count > 1 ? `Copy ${count} URLs` : 'Copy URL');

function computeEmptyMessage(opts: {
  loading: boolean;
  error?: string;
  mode: PaletteMode;
  hasChips: boolean;
}): string {
  if (opts.loading) {
    if (opts.mode === 'commands') return 'Loading commands…';
    if (opts.mode === 'dev') return 'Loading dev items…';
    return 'Searching open tabs and saved pages…';
  }
  if (opts.error) return opts.error;
  if (opts.mode === 'commands') return 'No matching commands';
  if (opts.mode === 'dev') return 'No matching dev items';
  if (opts.mode === 'workspaces') {
    return 'No matching workspaces. Create one in the Workspaces view.';
  }
  return opts.hasChips
    ? 'Nothing matches. Backspace removes the last chip.'
    : 'Nothing matches. Try fewer words, or -term to exclude.';
}

function computeEscHint(opts: {
  panel: Panel;
  selectedSize: number;
  mode: PaletteMode;
  input: string;
  chipsCount: number;
  surface: PaletteSurface;
}): string {
  if (opts.panel !== 'results') return 'back';
  const idleHint = opts.surface === 'full-tab' ? 'ready' : 'close';
  if (opts.mode === 'commands') return opts.input ? 'clear text' : idleHint;
  if (opts.selectedSize > 0) return 'clear selection';
  if (opts.input) return 'clear text';
  if (opts.chipsCount > 0) return 'clear chips';
  return idleHint;
}

/** "Add to Reading" for open tabs and saved pages; "and close" only when tabs are among them. */
function readingActions(targets: readonly RankedResult[]): ActionItem[] {
  const usable = targets.filter((r) => r.kind === 'tab' || r.kind === 'archive');
  if (usable.length === 0) return [];
  const count = usable.length;
  const list: ActionItem[] = [
    { id: 'reading', label: count > 1 ? `Add ${count} to Reading` : 'Add to Reading', hint: '' },
  ];
  const tabs = usable.flatMap((r) => (r.kind === 'tab' ? [r.tab] : []));
  if (tabs.length > 0) {
    // Unlike stashing, this closes only what it adds: a split partner stays.
    const halves = tabs.filter((t) => t.split).length;
    const only =
      halves === 0
        ? ''
        : halves < tabs.length
          ? ' (split partners stay open)'
          : ` (${count > 1 ? 'selected panes' : 'this pane'} only)`;
    list.push({ id: 'reading-close', label: `Add to Reading and close${only}`, hint: '' });
  }
  return list;
}

/** What the worker says about the current tab: whether it is in a split that can be changed. */
export interface LayoutState {
  canReplace: boolean;
  currentTabId?: number;
  currentWindowId?: number;
}
const NO_LAYOUT: LayoutState = { canReplace: false };

/**
 * Which split action makes sense for `result` (§7.15). Nothing goes beside itself, a pane is not
 * put where it already is, and a split has no room for a third pane: there it is replaced.
 */
function besideRules(result: RankedResult, layout: LayoutState) {
  const here =
    result.kind === 'tab' && (result.tab.id === layout.currentTabId || result.tab.split === true);
  return { beside: !here && !layout.canReplace, replace: !here && layout.canReplace };
}

export function buildActions(
  activeResult: RankedResult | undefined,
  results: readonly RankedResult[],
  selected: ReadonlySet<string>,
  layout: LayoutState = NO_LAYOUT
): ActionItem[] {
  if (!activeResult || activeResult.kind === 'workspace') return [];
  const picked = results.filter((result) => selected.has(result.key));
  const targets = picked.length > 0 ? picked : [activeResult];
  const count = Math.max(1, selected.size);
  const copyableCount = targets.filter(isCopyableLink).length;
  const split = besideRules(activeResult, layout);
  const list: ActionItem[] = [
    {
      id: 'open',
      label: activeResult.kind === 'archive' ? 'Reopen saved page' : 'Jump to tab',
      hint: '↵',
    },
    { id: 'new-tab', label: 'Open in new tab', hint: '⌘/Ctrl ↵' },
    {
      id: 'tags',
      label: count > 1 ? `Add tags to ${count} selected` : 'Add tags',
      hint: '⌘/Ctrl E',
    },
    ...(split.beside
      ? [{ id: 'beside' as const, label: 'Open beside this tab', hint: '⌥ ↵' }]
      : []),
    ...(split.replace
      ? [{ id: 'replace' as const, label: 'Replace the other pane', hint: '⌥ ↵' }]
      : []),
    { id: 'copy', label: copyUrlLabel(copyUrls(targets).length), hint: '' },
    // A selection with nothing copyable (workspaces only) has no Markdown to copy.
    ...(copyableCount > 0
      ? [
          {
            id: 'copy-markdown' as const,
            label: copyableCount > 1 ? `Copy ${copyableCount} as Markdown` : 'Copy as Markdown',
            hint: '',
          },
        ]
      : []),
    ...readingActions(targets),
  ];
  const pickedTabs = picked.filter((result) => result.kind === 'tab');
  const halves = (pickedTabs.length > 0 ? pickedTabs : [activeResult]).some(
    (result) => result.kind === 'tab' && result.tab.split
  );
  const stashLabel =
    pickedTabs.length > 0
      ? `Stash ${pickedTabs.length} selected open tabs${halves ? ' and their split partners' : ''}`
      : `Stash tab${halves ? ' and its split partner' : ''}`;
  if (activeResult.kind === 'tab' || pickedTabs.length > 0) {
    const reading = list.findIndex((a) => a.id === 'reading');
    list.splice(
      reading < 0 ? list.length : reading,
      0,
      {
        id: 'stash',
        label: stashLabel,
        hint: '⌘/Ctrl ⌫',
      },
      {
        id: 'suspend',
        label:
          pickedTabs.length > 0 ? `Suspend ${pickedTabs.length} selected open tabs` : 'Suspend',
        hint: '',
      },
      {
        id: 'snooze',
        label:
          pickedTabs.length > 1 ? `Snooze ${pickedTabs.length} selected open tabs…` : 'Snooze…',
        hint: '',
      }
    );
  }
  return list;
}

function ChipList({
  chips,
  tagColors,
  onFlip,
  onRemove,
}: {
  chips: readonly string[];
  tagColors: Record<string, TagColor> | undefined;
  onFlip: (index: number, chip: string) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <>
      {chips.map((chip, index) => {
        const excluded = chip.startsWith('-');
        const body = excluded ? chip.slice(1) : chip;
        const tagName =
          body.startsWith('#') || body.startsWith('=#') ? body.replace(/^=?#/, '') : undefined;
        const color = tagName ? (tagColors?.[tagName] ?? colorForName(tagName)) : 'grey';
        const flippable = canFlipChip(chip);
        return (
          <span
            key={chip}
            className={`tg tg-${color} ${excluded ? 'tg-neg tagged-chip-exclude' : ''} tagged-chip`}
          >
            {flippable ? (
              <button
                type="button"
                className="tagged-chip-toggle"
                aria-label={`Flip ${chip}`}
                title="Click to flip include/exclude"
                onClick={() => onFlip(index, chip)}
              >
                {chip}
              </button>
            ) : (
              <span className="tagged-chip-label">{chip}</span>
            )}
            <button
              type="button"
              className="tagged-chip-remove"
              aria-label={`Remove ${chip}`}
              onClick={() => onRemove(index)}
            >
              ×
            </button>
          </span>
        );
      })}
    </>
  );
}

function CommandPaletteList({
  commands,
  activeCommand,
  loading,
  error,
  emptyMessage,
  onRefresh,
  onSelectIndex,
  onRun,
}: {
  commands: readonly PaletteCommandItem[];
  activeCommand: PaletteCommandItem | undefined;
  loading: boolean;
  error?: string;
  emptyMessage: string;
  onRefresh: () => void;
  onSelectIndex: (index: number) => void;
  onRun: (cmd: PaletteCommandItem) => void;
}) {
  if (commands.length === 0) {
    return (
      <div
        id="tagged-results-list"
        role="listbox"
        aria-label="Commands"
        aria-busy={loading}
        className="tagged-results"
      >
        <output className="tagged-empty">
          {emptyMessage}
          {error ? (
            <button type="button" className="btn btn-xs" onClick={onRefresh}>
              Retry
            </button>
          ) : null}
        </output>
      </div>
    );
  }
  return (
    <Command
      shouldFilter={false}
      vimBindings={false}
      disablePointerSelection
      value={activeCommand?.id ?? ''}
      onValueChange={(value) => {
        const idx = commands.findIndex((item) => item.id === value);
        if (idx >= 0) onSelectIndex(idx);
      }}
      label="Tagged commands"
      className="tagged-command"
    >
      <div
        id="tagged-results-list"
        role="listbox"
        aria-label="Commands"
        aria-busy={loading}
        className="tagged-results"
      >
        <Command.Group heading="Commands" className="tagged-result-group">
          {commands.map((cmd, index) => {
            const isActive = activeCommand?.id === cmd.id;
            return (
              <div
                key={cmd.id}
                className="prow tagged-result-row"
                data-active={isActive}
                data-command-id={cmd.id}
              >
                <Command.Item asChild value={cmd.id} onSelect={() => onRun(cmd)}>
                  <div
                    id={resultDomId(`cmd:${cmd.id}`)}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isActive}
                    className="tagged-result-main tagged-cmd-main"
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => onSelectIndex(index)}
                  >
                    {cmd.color ? (
                      <span
                        className={`ws-dot tg-${cmd.color} tagged-cmd-dot`}
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="tagged-cmd-icon" aria-hidden="true">
                        ›
                      </span>
                    )}
                    <span className="tagged-result-copy">
                      <span className="tagged-result-title">{cmd.title}</span>
                      <span className="tagged-result-meta">{cmd.subtitle}</span>
                    </span>
                    {cmd.hint ? <kbd className="tagged-cmd-hint">{cmd.hint}</kbd> : null}
                  </div>
                </Command.Item>
              </div>
            );
          })}
        </Command.Group>
      </div>
    </Command>
  );
}

function DevPaletteList({
  items,
  activeItem,
  loading,
  error,
  emptyMessage,
  onRefresh,
  onSelectIndex,
  onRun,
}: {
  items: readonly DevItem[];
  activeItem: DevItem | undefined;
  loading: boolean;
  error?: string;
  emptyMessage: string;
  onRefresh: () => void;
  onSelectIndex: (index: number) => void;
  onRun: (item: DevItem) => void;
}) {
  if (items.length === 0) {
    return (
      <div
        id="tagged-results-list"
        role="listbox"
        aria-label="Dev items"
        aria-busy={loading}
        className="tagged-results"
      >
        <output className="tagged-empty">
          {emptyMessage}
          {error ? (
            <button type="button" className="btn btn-xs" onClick={onRefresh}>
              Retry
            </button>
          ) : null}
        </output>
      </div>
    );
  }
  const icon: Record<DevItem['kind'], string> = {
    environment: '⇄',
    preset: '≡',
    profile: '🔑',
    pr: '↗',
  };
  const kindLabel: Record<DevItem['kind'], string> = {
    environment: 'Environment',
    preset: 'Query preset',
    profile: 'Profile',
    pr: 'Pull request',
  };
  const itemValue = (item: DevItem) => `${item.kind}:${item.id}`;
  return (
    <Command
      shouldFilter={false}
      vimBindings={false}
      disablePointerSelection
      value={activeItem ? itemValue(activeItem) : ''}
      onValueChange={(value) => {
        const idx = items.findIndex((item) => itemValue(item) === value);
        if (idx >= 0) onSelectIndex(idx);
      }}
      label="Tagged dev items"
      className="tagged-command"
    >
      <div
        id="tagged-results-list"
        role="listbox"
        aria-label="Dev items"
        aria-busy={loading}
        className="tagged-results"
      >
        <Command.Group heading="Dev" className="tagged-result-group">
          {items.map((item, index) => {
            const value = itemValue(item);
            const isActive = activeItem !== undefined && itemValue(activeItem) === value;
            return (
              <div
                key={value}
                className="prow tagged-result-row"
                data-active={isActive}
                data-dev-kind={item.kind}
                data-dev-id={item.id}
              >
                <Command.Item asChild value={value} onSelect={() => onRun(item)}>
                  <div
                    id={resultDomId(`dev:${value}`)}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isActive}
                    className="tagged-result-main tagged-cmd-main"
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={() => onSelectIndex(index)}
                  >
                    <span className="tagged-cmd-icon" aria-hidden="true">
                      {icon[item.kind]}
                    </span>
                    <span className="tagged-result-copy">
                      <span className="tagged-result-title">{item.name}</span>
                      <span className="tagged-result-meta">
                        {kindLabel[item.kind]} · {item.detail}
                      </span>
                    </span>
                    {item.kind === 'environment' ? (
                      <kbd className="tagged-cmd-hint">⌘↵ compare</kbd>
                    ) : null}
                  </div>
                </Command.Item>
              </div>
            );
          })}
        </Command.Group>
      </div>
    </Command>
  );
}

function ResultsPaletteList({
  results,
  groups,
  activeResult,
  selected,
  tagColors,
  now,
  windowName,
  loading,
  error,
  emptyMessage,
  onRefresh,
  onSelectIndex,
  onOpen,
  onToggle,
  onActions,
}: {
  windowName: (id: number) => string;
  results: readonly RankedResult[];
  groups: readonly ResultGroup[];
  activeResult: RankedResult | undefined;
  selected: ReadonlySet<string>;
  tagColors: Record<string, TagColor>;
  now?: number;
  loading: boolean;
  error?: string;
  emptyMessage: string;
  onRefresh: () => void;
  onSelectIndex: (index: number) => void;
  onOpen: (result: RankedResult, newTab: boolean) => void;
  onToggle: (key: string) => void;
  onActions: (index: number) => void;
}) {
  if (results.length === 0) {
    return (
      <div
        id="tagged-results-list"
        role="listbox"
        aria-label="Tagged results"
        aria-multiselectable="true"
        aria-busy={loading}
        className="tagged-results"
      >
        <output className="tagged-empty">
          {emptyMessage}
          {error ? (
            <button type="button" className="btn btn-xs" onClick={onRefresh}>
              Retry
            </button>
          ) : null}
        </output>
      </div>
    );
  }
  return (
    <Command
      shouldFilter={false}
      vimBindings={false}
      disablePointerSelection
      value={activeResult?.key ?? ''}
      onValueChange={(value) => {
        const idx = results.findIndex((item) => item.key === value);
        if (idx >= 0) onSelectIndex(idx);
      }}
      label="Tagged palette"
      className="tagged-command"
    >
      <div
        id="tagged-results-list"
        role="listbox"
        aria-label="Tagged results"
        aria-multiselectable="true"
        aria-busy={loading}
        className="tagged-results"
      >
        {groups.map((group) => (
          <Command.Group key={group.kind} heading={group.label} className="tagged-result-group">
            {group.items.map((result) => (
              <ResultRow
                key={result.key}
                result={result}
                active={activeResult?.key === result.key}
                picked={selected.has(result.key)}
                tagColors={tagColors}
                now={now}
                windowName={result.kind === 'tab' ? windowName(result.tab.windowId) : undefined}
                onActivate={() =>
                  onSelectIndex(results.findIndex((item) => item.key === result.key))
                }
                onOpen={(newTab) => onOpen(result, newTab)}
                onToggle={() => onToggle(result.key)}
                onActions={() => {
                  if (result.kind === 'workspace') return;
                  onActions(results.findIndex((item) => item.key === result.key));
                }}
              />
            ))}
          </Command.Group>
        ))}
      </div>
    </Command>
  );
}

const MODE_PLACEHOLDERS: Record<PaletteMode, string> = {
  all: 'Search tabs and saved pages…',
  commands: 'Run a command…',
  dev: '! Switch environment, toggle preset, apply profile…',
  workspaces: 'Workspaces',
};

function computeActiveDomId(
  panel: Panel,
  mode: PaletteMode,
  activeCommand: PaletteCommandItem | undefined,
  activeResult: RankedResult | undefined,
  activeDev?: DevItem
): string | undefined {
  if (panel !== 'results') return undefined;
  if (mode === 'commands')
    return activeCommand ? resultDomId(`cmd:${activeCommand.id}`) : undefined;
  if (mode === 'dev')
    return activeDev ? resultDomId(`dev:${activeDev.kind}:${activeDev.id}`) : undefined;
  return activeResult ? resultDomId(activeResult.key) : undefined;
}

function recordPaletteRowMeasures(): void {
  try {
    performance.mark('tagged:palette:rows');
    performance.measure(
      'tagged:palette:input-to-results',
      'tagged:palette:input',
      'tagged:palette:results'
    );
    performance.measure(
      'tagged:palette:input-to-rows',
      'tagged:palette:input',
      'tagged:palette:rows'
    );
  } catch {
    // Performance marks are diagnostic only, not a functional or CI timing gate.
  }
}

function recordPopoverFocusMarks(): void {
  try {
    performance.mark('tagged:popover:navigation-start', { startTime: 0 });
    performance.mark('tagged:popover:input-focusable');
    performance.measure(
      'tagged:popover:navigation-to-input',
      'tagged:popover:navigation-start',
      'tagged:popover:input-focusable'
    );
  } catch {
    // Navigation/focus timing is diagnostic only and must never prevent the palette mounting.
  }
}

const isHttpUrl = (url: string | undefined): url is string => {
  if (!url) return false;
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

const toTagTarget = (result: RankedResult): PopoverTagTarget | undefined => {
  const url = resultUrl(result);
  if (!isHttpUrl(url) || result.kind === 'workspace') return undefined;
  return { key: result.key, url, title: resultTitle(result), tagNames: result.tagNames };
};

/** `YYYY-MM-DDTHH:mm` in the person's local time, the value a datetime-local input takes. */
const toLocalInputValue = (ms: number): string => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const canFlipChip = (chip: string): boolean => {
  const body = chip.startsWith('-') ? chip.slice(1) : chip;
  return body.startsWith('#') || body.startsWith('=#') || body.startsWith('is:');
};

const flipChip = (chip: string) => (chip.startsWith('-') ? chip.slice(1) : `-${chip}`);

const formatTagBatchSummary = (
  name: string,
  succeeded: number,
  skipped: number,
  failed: number
): string => {
  const notes: string[] = [];
  if (skipped > 0) notes.push(`skipped ${skipped} non-http(s)`);
  if (failed > 0) notes.push(`${failed} failed`);
  const base = `Added #${name} to ${succeeded} page${succeeded === 1 ? '' : 's'}`;
  return notes.length > 0 ? `${base} (${notes.join(', ')})` : base;
};

async function sendTagBatch(
  transport: PaletteTransport,
  taggable: PopoverTagTarget[],
  name: string
): Promise<{ succeeded: number; failed: number; lastError?: string }> {
  let succeeded = 0;
  let failed = 0;
  let lastError: string | undefined;
  for (const page of taggable) {
    try {
      await transport.send('tags.tagPage', {
        url: page.url,
        title: page.title,
        tags: [...new Set([...page.tagNames, name])],
      });
      succeeded += 1;
    } catch (error) {
      failed += 1;
      lastError = error instanceof Error ? error.message : 'The action failed.';
    }
  }
  return { succeeded, failed, lastError };
}

const MAX_PENDING_NAV = 50;

/** A press on a menu's heading or padding must not take the keyboard from the search box. */
const keepFocus = (event: MouseEvent<HTMLElement>) => {
  if (!(event.target as HTMLElement).closest('button, input, label')) event.preventDefault();
};

const INTERACTIVE =
  'a, button, input, select, textarea, label, summary, [tabindex], [role="dialog"]';

function wrapFocus(event: KeyboardEvent<HTMLElement>): void {
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>(INTERACTIVE)].filter(
    (el) =>
      !el.matches(':disabled, [tabindex="-1"], label, [role="dialog"]') && !el.closest('[inert]')
  );
  const edge = event.shiftKey ? all[0] : all.at(-1);
  if (document.activeElement !== edge) return;
  event.preventDefault();
  (event.shiftKey ? all.at(-1) : all[0])?.focus();
}

export function TaggedApp({
  title = 'Tagged',
  surface = 'full-tab',
  transport = getDefaultExtensionTransport(),
  clipboard = defaultClipboard,
  initialQuery = '',
}: TaggedAppProps) {
  const [input, setInput] = useState(initialQuery);
  const [chips, setChips] = useState<string[]>([]);
  const [storedIndex, setActiveIndex] = useState(0);
  // The row the user highlighted. Late results move around it; only the user moves the highlight.
  const [pinned, setPinned] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<Panel>('results');
  const [panelTargets, setPanelTargets] = useState<PopoverTagTarget[]>([]);
  const [panelSkipped, setPanelSkipped] = useState(0);
  const [tagEditorError, setTagEditorError] = useState('');
  // The menu row the keys or the pointer chose, by id: rows can come and go while it is open.
  const [pinnedAction, setPinnedAction] = useState<string>();
  const [status, setStatus] = useState('');
  const [layout, setLayout] = useState<LayoutState>(NO_LAYOUT);
  // The open actions or snooze menu: it reaches past the palette, so it is placed and guarded.
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  // A command waiting for Enter again (above 10 tabs, a restore), and the Undo of the last bulk close.
  const [confirm, setConfirm] = useState<{ commandId: PaletteCommandId; token: string } | null>(
    null
  );
  const [undo, setUndo] = useState<{ id: string } | null>(null);
  // What the "Do this…" box starts with.
  const [requestText, setRequestText] = useState('');
  // What the last workspace open found outside its group: rows to jump to, and pages to add.
  const [found, setFound] = useState<{
    id: string;
    input: string;
    elsewhere: Elsewhere[];
    more: number;
  } | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<SnoozeTarget | null>(null);
  const [snoozePresets, setSnoozePresets] = useState<SnoozePresetItem[]>([]);
  const [snoozeCustom, setSnoozeCustom] = useState<string | null>(null);
  // Tabs that came back from snooze quietly (no notification permission) since the palette was
  // last opened. Asking consumes it, so it shows once.
  const [backBadge, setBackBadge] = useState(0);
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const pendingCursorRef = useRef<number | null>(null);
  const tagModeInitialized = useRef(false);
  const prevPanelRef = useRef<Panel>('results');

  // Result-navigation keys pressed while a query is in flight (the 25 ms debounce plus the round
  // trip). They are replayed against the fresh results once they land, and dropped if the user
  // types or edits chips first, because the result set they were aimed at is gone.
  const pendingNavRef = useRef<Array<{ down: boolean; shift: boolean }>>([]);
  const updateInput = (next: SetStateAction<string>, nextCursor: number | null = null) => {
    pendingNavRef.current = [];
    setConfirm(null);
    setActiveIndex(0);
    setPinned(undefined);
    setPanel('results');
    setCursor(nextCursor);
    setInput(next);
  };
  const updateChips = (next: SetStateAction<string[]>) => {
    pendingNavRef.current = [];
    setActiveIndex(0);
    setPinned(undefined);
    setPanel('results');
    setChips(next);
  };

  const cursorForSuggest =
    pendingCursorRef.current ?? inputRef.current?.selectionStart ?? cursor ?? input.length;
  const palette = usePaletteQuery(transport, input, chips, cursorForSuggest);
  const activeIndexRef = useRef(0);
  const groups = useMemo(() => {
    const keyword = palette.results ?? [];
    // Merged once, when an answer arrives: the rows down to the selected one stay where they are.
    const raw = palette.meaning
      ? mergeMeaning(
          keyword,
          palette.meaning.results,
          palette.meaning.terms,
          activeIndexRef.current
        )
      : keyword;
    const labels = { tab: 'Open tabs', archive: 'Saved pages', workspace: 'Workspaces' } as const;
    return (['tab', 'archive', 'workspace'] as const)
      .map((kind) => ({
        kind,
        label: labels[kind],
        // A tab found by meaning alone is listed with the saved pages, below the open tabs.
        items: raw.filter((r) => (r.kind === 'tab' && r.viaMeaning ? 'archive' : r.kind) === kind),
      }))
      .filter((group) => group.items.length > 0);
  }, [palette.results, palette.meaning]);
  const results = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const mode = modeOf(input);
  const commands = useMemo(
    () => (mode === 'commands' ? (palette.commands ?? []) : []),
    [mode, palette.commands]
  );
  const devItems = useMemo(
    () => (mode === 'dev' ? (palette.devItems ?? []) : []),
    [mode, palette.devItems]
  );

  const windowName = useWindowNames(results, layout.currentWindowId);
  const actionableRef = useRef<RankedResult[]>([]);
  actionableRef.current = palette.current ? results : [];
  // "Do this…" sits after the results and never moves them.
  const offerRequest = mode === 'all' && chips.length === 0 && looksLikeRequest(input);
  const rows = results.length + (offerRequest ? 1 : 0);
  const rowKeys =
    mode === 'commands'
      ? commands.map((c) => c.id as string)
      : mode === 'dev'
        ? devItems.map(devKey)
        : [...results.map((r) => r.key), ...(offerRequest ? [DO_ROW_ID] : [])];
  const pinnedAt = pinned === undefined ? -1 : rowKeys.indexOf(pinned);
  const activeIndex = pinnedAt < 0 ? storedIndex : pinnedAt;
  activeIndexRef.current = activeIndex;
  const highlight = (index: number) => {
    setActiveIndex(index);
    setPinned(rowKeys[index]);
  };
  const onDoRow = offerRequest && activeIndex >= results.length;
  const activeResult = (
    onDoRow ? undefined : results[Math.min(activeIndex, Math.max(0, results.length - 1))]
  ) as RankedResult | undefined;
  const openRequest = (text: string) => {
    setRequestText(text);
    setPanel('request');
  };
  const activeCommand =
    mode === 'commands'
      ? (commands[Math.min(activeIndex, Math.max(0, commands.length - 1))] as
          | PaletteCommandItem
          | undefined)
      : undefined;
  const activeDev =
    mode === 'dev'
      ? (devItems[Math.min(activeIndex, Math.max(0, devItems.length - 1))] as DevItem | undefined)
      : undefined;
  const activeDomId = onDoRow
    ? DO_ROW_ID
    : computeActiveDomId(panel, mode, activeCommand, activeResult, activeDev);

  useEffect(() => {
    // Moving to another command withdraws a pending confirmation.
    if (confirm && activeCommand && activeCommand.id !== confirm.commandId) {
      setConfirm(null);
      setStatus('');
    }
  }, [confirm, activeCommand]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (pendingCursorRef.current === null) return;
    const pos = pendingCursorRef.current;
    pendingCursorRef.current = null;
    inputRef.current?.setSelectionRange(pos, pos);
  });

  useEffect(() => {
    // "Do this…" keeps its highlight however it got it: Enter must never open a page instead.
    if (palette.current && onDoRow) setPinned(DO_ROW_ID);
  }, [palette.current, onDoRow]);

  useEffect(() => {
    if (storedIndex !== activeIndex) setActiveIndex(activeIndex);
  }, [storedIndex, activeIndex]);

  useEffect(() => {
    if (!palette.current) return;
    const count = mode === 'commands' ? commands.length : mode === 'dev' ? devItems.length : rows;
    if (activeIndex >= count) setActiveIndex(Math.max(0, count - 1));
    const keys = new Set(results.map((result) => result.key));
    setSelected((old) => {
      const next = new Set([...old].filter((key) => keys.has(key)));
      return next.size === old.size ? old : next;
    });
  }, [results, rows, commands.length, devItems.length, mode, activeIndex, palette.current]);

  useEffect(() => {
    if (!palette.current || pendingNavRef.current.length === 0) return;
    const pending = pendingNavRef.current;
    pendingNavRef.current = [];
    if (mode === 'commands' || results.length === 0) return;
    let index = Math.min(activeIndex, results.length - 1);
    const picked: string[] = [];
    for (const step of pending) {
      const direction = step.down ? 1 : -1;
      const next = step.shift
        ? Math.max(0, Math.min(results.length - 1, index + direction))
        : (index + direction + results.length) % results.length;
      if (step.shift) {
        const from = results[index]?.key;
        const to = results[next]?.key;
        if (from) picked.push(from);
        if (to) picked.push(to);
      }
      index = next;
    }
    if (picked.length > 0) setSelected((old) => new Set([...old, ...picked]));
    setActiveIndex(index);
    setPinned(results[index]?.key);
  }, [palette.current, results, mode, activeIndex]);

  useEffect(() => {
    if (tagModeInitialized.current || surface === 'full-tab' || !palette.current) return;
    const ctx = palette.popoverContext;
    if (!ctx) return;
    tagModeInitialized.current = true;
    if (ctx.mode !== 'tag') return;
    if (ctx.target) {
      setTagEditorError('');
      setPanelSkipped(0);
      setPanelTargets([ctx.target]);
      setPanel('tags');
    } else {
      setStatus(ctx.refusal ?? 'This page cannot be tagged.');
    }
  }, [surface, palette.current, palette.popoverContext]);

  // A page can take the keyboard from the in-page palette, and what is typed then goes to the
  // page. So it closes when its window loses focus, as the toolbar popup does.
  useFocusGuard(surface === 'popover', (early) => {
    void transport.send('popover.close', early ? { reopen: true } : {}).catch(() => undefined);
  });

  const paletteRef = useRef<HTMLElement>(null);
  useClickGuard(
    surface === 'popover',
    paletteRef,
    () =>
      setStatus(
        'Click ignored: something may be covering Tagged. Use the keyboard or the toolbar button.'
      ),
    menu
  );
  useFitInWindow(menu, paletteRef);

  useEffect(() => {
    if (surface === 'full-tab') return;
    inputRef.current?.focus();
    if (surface === 'popover') recordPopoverFocusMarks();
  }, [surface]);

  useEffect(() => {
    const prev = prevPanelRef.current;
    prevPanelRef.current = panel;
    if (panel === 'actions' || (panel === 'results' && prev !== 'results')) {
      inputRef.current?.focus();
    }
  }, [panel]);

  useEffect(() => {
    if (!activeDomId || panel !== 'results') return;
    const row = document.getElementById(activeDomId);
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    recordPaletteRowMeasures();
  }, [activeDomId, panel]);

  const closeSurface = async () => {
    if (surface === 'popover') {
      try {
        await transport.send('popover.close', {});
      } catch {
        if (mounted.current) setStatus('Could not close the popover. Press Esc again to retry.');
      }
    } else if (surface === 'popup') {
      window.close();
    }
  };

  const perform = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      if (mounted.current) setStatus(error instanceof Error ? error.message : 'The action failed.');
    } finally {
      if (mounted.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  // ⌘↵ opens a workspace in a new window; above 20 tabs a second Enter confirms.
  const openWorkspaceResult = async (id: string, newWindow: boolean, add = false) => {
    await perform(async () => {
      const commandId = `open-workspace:${id}` as const;
      const token = confirm?.commandId === commandId ? confirm.token : undefined;
      const reply = await transport.send('workspaces.open', {
        id,
        ...(newWindow ? { where: 'window' as const } : {}),
        ...(token ? { confirm: token } : {}),
        ...(add ? { add } : {}),
      });
      if (!mounted.current) return;
      setStatus(reply.summary);
      setConfirm(reply.status === 'confirm' ? { commandId, token: reply.token } : null);
      const elsewhere = 'elsewhere' in reply ? reply.elsewhere : [];
      const more = reply.status === 'jumped' ? reply.more : 0;
      const report = elsewhere.length > 0 || more > 0;
      if (reply.status !== 'confirm') {
        setFound(report ? { id, input, elsewhere, more } : null);
      }
      const done = reply.status === 'opened' || reply.status === 'jumped';
      // Stay open while there is something to say: a closed popup would lose the jump rows.
      if (done && !report && surface !== 'full-tab') await closeSurface();
    });
  };

  const openResult = async (result: RankedResult | undefined, newTab = false) => {
    if (!result || !actionableRef.current.some((item) => item.key === result.key)) return;
    if (result.kind === 'workspace') return openWorkspaceResult(result.workspace.id, newTab);
    const target = resultTarget(result);
    if (!target) return;
    await perform(async () => {
      const opened = await transport.send('results.open', { target, newTab });
      if (!mounted.current) return;
      setStatus(
        result.kind === 'tab' && !newTab
          ? `Jumped to ${resultTitle(result)}`
          : `Opened ${resultTitle(result)} in tab ${opened.tabId}`
      );
      if (surface !== 'full-tab') await closeSurface();
    });
  };

  const askLayout = async (): Promise<LayoutState> =>
    (await transport.send('layouts.state', {}).catch(() => undefined)) ?? NO_LAYOUT;

  /** `replace` left out: whichever the current tab's split calls for (Alt+Enter). */
  const openBesideResult = async (result: RankedResult | undefined, replace?: boolean) => {
    if (!result || result.kind === 'workspace') return;
    if (!actionableRef.current.some((item) => item.key === result.key)) return;
    await perform(async () => {
      const swap = replace ?? besideRules(result, await askLayout()).replace;
      const reply = await transport.send('layouts.openBeside', {
        ...(result.kind === 'tab' ? { tabId: result.tab.id } : { key: result.page.key }),
        ...(swap ? { replace: true } : {}),
      });
      if (!mounted.current) return;
      setStatus(reply.summary);
      // A refusal keeps the palette open, with the reason. A replaced pane does too: which tab
      // went where is worth reading.
      if (reply.done && swap) {
        palette.refresh();
        void askLayout().then(setLayout);
      } else if (reply.done && surface !== 'full-tab') await closeSurface();
    });
  };

  const selectedResults = () => {
    const current = actionableRef.current;
    return current.filter((result) => selected.has(result.key));
  };
  const targetResults = () => {
    const picked = selectedResults();
    return picked.length > 0 ? picked : activeResult && palette.current ? [activeResult] : [];
  };

  const stashResults = async (candidates: RankedResult[]) => {
    const current = actionableRef.current;
    const allowed = candidates.filter((candidate) => current.some((r) => r.key === candidate.key));
    const tabIds = allowed.flatMap((result) => (result.kind === 'tab' ? [result.tab.id] : []));
    if (tabIds.length === 0) {
      setStatus('Only open tabs can be stashed; saved pages are already safe.');
      return;
    }
    await perform(async () => {
      const reply = await transport.send('stash.tabs', { tabIds });
      if (!mounted.current) return;
      setStatus(reply.summary);
      setSelected(new Set());
      setPanel('results');
      palette.refresh();
    });
  };

  const suspendResults = async (candidates: RankedResult[]) => {
    const current = actionableRef.current;
    const allowed = candidates.filter((candidate) => current.some((r) => r.key === candidate.key));
    const tabIds = allowed.flatMap((result) => (result.kind === 'tab' ? [result.tab.id] : []));
    if (tabIds.length === 0) {
      setStatus('Only open tabs can be suspended.');
      return;
    }
    await perform(async () => {
      const reply = await transport.send('tabs.suspend', { tabIds });
      if (!mounted.current) return;
      setStatus(reply.summary);
      setSelected(new Set());
      setPanel('results');
      palette.refresh();
    });
  };

  const readingResults = async (candidates: RankedResult[], close: boolean) => {
    const tabIds = candidates.flatMap((r) => (r.kind === 'tab' ? [r.tab.id] : []));
    const keys = candidates.flatMap((r) => (r.kind === 'archive' ? [r.key] : []));
    if (tabIds.length + keys.length === 0) return;
    await perform(async () => {
      const reply = await transport.send('reading.add', { tabIds, keys, close });
      if (!mounted.current) return;
      setStatus(reply.summary);
      setUndo(reply.undo ? { id: `reading:${reply.undo}` } : null);
      setSelected(new Set());
      palette.refresh();
    });
  };

  const addTagToTargets = async (targets: PopoverTagTarget[], rawName: string, preSkipped = 0) => {
    setTagEditorError('');
    const name = normaliseTagName(rawName);
    if (!name) {
      const msg = 'Type a tag name first.';
      setTagEditorError(msg);
      setStatus(msg);
      return;
    }
    const taggable = targets.filter((page) => isHttpUrl(page.url));
    const skipped = preSkipped + (targets.length - taggable.length);
    if (taggable.length === 0) {
      const msg =
        targets.length > 0
          ? 'Only http(s) pages can be tagged.'
          : 'Select a tab or saved page before creating a tag.';
      setTagEditorError(msg);
      setStatus(msg);
      return;
    }
    await perform(async () => {
      const { succeeded, failed, lastError } = await sendTagBatch(transport, taggable, name);
      if (!mounted.current) return;
      if (succeeded === 0) {
        const msg = lastError ?? 'Could not add tag.';
        setTagEditorError(msg);
        setStatus(msg);
        return;
      }
      const summary = formatTagBatchSummary(name, succeeded, skipped, failed);
      setStatus(summary);
      palette.refresh();
      if (failed > 0) {
        setTagEditorError(summary);
        return;
      }
      setTagEditorError('');
      setPanelSkipped(0);
      setPanel('results');
    });
  };

  const openTagEditor = () => {
    const candidates = targetResults();
    if (candidates.length === 0) {
      setStatus('Select a tab or saved page to edit tags.');
      return;
    }
    const targets = candidates.flatMap((result) => {
      const target = toTagTarget(result);
      return target ? [target] : [];
    });
    if (targets.length === 0) {
      setStatus(
        candidates.every((result) => result.kind === 'workspace')
          ? 'Select a tab or saved page to edit tags.'
          : 'Only http(s) pages can be tagged.'
      );
      return;
    }
    setTagEditorError('');
    setPanelSkipped(candidates.length - targets.length);
    setPanelTargets(targets);
    setPanel('tags');
  };

  const copyUrlResults = async (candidates: RankedResult[]) => {
    const urls = copyUrls(candidates);
    if (urls.length === 0) {
      setStatus('This result has no URL to copy.');
      return;
    }
    await perform(async () => {
      await clipboard.writeText(urls.join('\n'));
      if (mounted.current) {
        setStatus(urls.length === 1 ? 'URL copied' : `Copied ${urls.length} URLs`);
      }
    });
  };

  const copyMarkdownResults = async (candidates: RankedResult[]) => {
    const links = candidates.flatMap((result) => {
      const url = resultUrl(result)?.trim();
      return url && result.kind !== 'workspace' ? [{ title: resultTitle(result), url }] : [];
    });
    const markdown = formatMarkdownLinks(links);
    if (!markdown) {
      setStatus('Only tabs and saved pages can be copied as Markdown.');
      return;
    }
    await perform(async () => {
      await clipboard.writeText(markdown);
      if (mounted.current) {
        setStatus(
          links.length === 1 ? 'Copied Markdown link' : `Copied ${links.length} Markdown links`
        );
      }
    });
  };

  const applyCommandReply = async (
    reply: {
      summary: string;
      clipboardText?: string;
      closeSurface?: boolean;
      confirm?: { token: string; prompt: string };
      undo?: { id: string };
    },
    commandId?: PaletteCommandId
  ): Promise<boolean> => {
    if (reply.clipboardText !== undefined) {
      await clipboard.writeText(reply.clipboardText);
    }
    if (!mounted.current) return false;
    setStatus(reply.summary);
    setConfirm(reply.confirm && commandId ? { commandId, token: reply.confirm.token } : null);
    setUndo(reply.undo ?? null);
    // A prompt changes nothing yet: leave the list (and the highlighted command) as it is.
    if (reply.confirm) return false;
    if (reply.closeSurface && surface !== 'full-tab') {
      await closeSurface();
      return true;
    }
    if (reply.clipboardText === undefined) {
      palette.refresh();
    }
    return false;
  };

  const runCommand = async (cmd: PaletteCommandItem | undefined, add = false) => {
    // "Add them" is a button of its own, not a row that may be stale.
    if (!cmd || !(add || palette.current)) return;
    if (cmd.id === 'do-this') return openRequest('');
    const workspaceId = parseOpenWorkspaceId(cmd.id);
    if (workspaceId) return openWorkspaceResult(workspaceId, false);
    if (cmd.id === 'snooze-tab' || cmd.id === 'snooze-group') {
      await openSnoozePanel({
        kind: 'scope',
        scope: cmd.id === 'snooze-tab' ? 'tab' : 'group',
        label: cmd.id === 'snooze-tab' ? 'this tab' : 'this group',
      });
      return;
    }
    let closing = false;
    await perform(async () => {
      const answering = confirm?.commandId === cmd.id ? confirm.token : undefined;
      const reply = await transport.send('commands.run', {
        id: cmd.id,
        ...(answering === undefined ? {} : { confirm: answering }),
        ...(add ? { add } : {}),
      });
      if (!mounted.current) return;
      if (!reply.confirm) {
        const { elsewhere = [], more = 0 } = reply;
        const report = elsewhere.length > 0 || more > 0;
        setFound(report ? { id: cmd.id, input, elsewhere, more } : null);
      }
      closing = await applyCommandReply(reply, cmd.id);
    });
    if (!closing && mounted.current) {
      inputRef.current?.focus();
    }
  };

  /**
   * Applies the highlighted `!` row. A successful switch/toggle/apply closes the surface (like a
   * command jump); a refusal, no-match or missing permission keeps the palette open so the
   * message is readable. Cmd/Ctrl+Enter compares on an environment row (§7.15); on any other
   * row it just runs it.
   */
  const runDev = async (item: DevItem | undefined, compare = false) => {
    if (!item || !palette.current) return;
    const comparing = compare && item.kind === 'environment';
    let closing = false;
    await perform(async () => {
      const reply = comparing
        ? await transport.send('dev.compare', { id: item.id })
        : await transport.send('dev.run', { kind: item.kind, id: item.id });
      if (!mounted.current) return;
      setStatus(reply.summary);
      const succeeded =
        'mode' in reply
          ? reply.mode !== 'refused'
          : ['switched', 'on', 'off', 'applied'].includes(reply.outcome);
      if (succeeded && surface !== 'full-tab') {
        await closeSurface();
        closing = true;
      }
    });
    if (!closing && mounted.current) {
      inputRef.current?.focus();
    }
  };

  const runUndo = async () => {
    if (!undo) return;
    const id = undo.id;
    await perform(async () => {
      const reply = await transport.send('tabs.bulkUndo', { id });
      if (!mounted.current) return;
      setUndo(null);
      setStatus(reply.summary);
      palette.refresh();
    });
    if (mounted.current) inputRef.current?.focus();
  };

  const toggleSelected = (key: string) => {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const applyCommitResult = (res: CommitResult): boolean => {
    if (!res.committed) return false;
    pendingCursorRef.current = res.cursor;
    updateChips((old) => (old.includes(res.chip.raw) ? old : [...old, res.chip.raw]));
    updateInput(res.input, res.cursor);
    return true;
  };

  const commitWithSuggestion = (suggestion?: string): boolean => {
    const cursor = inputRef.current?.selectionStart ?? input.length;
    const ok = applyCommitResult(commit(input, cursor, { completeTag: suggestion }));
    inputRef.current?.focus();
    return ok;
  };

  const actions = useMemo(
    () => buildActions(activeResult, results, selected, layout),
    [activeResult, results, selected, layout]
  );

  const menuIds: string[] =
    panel === 'snooze' ? snoozePresets.map((p) => p.id) : actions.map((a) => a.id);
  const actionIndex = Math.max(0, menuIds.indexOf(pinnedAction ?? ''));
  const setActionIndex = (index: number) => setPinnedAction(menuIds[index]);

  // Asked at the start, and again as the action list opens: the split may have changed since.
  useEffect(() => {
    if (panel !== 'actions' && panel !== 'results') return;
    let live = true;
    transport
      .send('layouts.state', {})
      .then((r) => {
        if (!live || !r) return;
        setLayout((old) =>
          old.canReplace === r.canReplace &&
          old.currentTabId === r.currentTabId &&
          old.currentWindowId === r.currentWindowId
            ? old
            : r
        );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [transport, panel]);

  useEffect(() => {
    if (panel === 'actions' && actions.length === 0) setPanel('results');
  }, [panel, actions.length]);

  useEffect(() => {
    let live = true;
    transport
      .send('snooze.presets', {})
      .then((r) => {
        if (live && r.badge > 0) setBackBadge(r.badge);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [transport]);

  const openSnoozePanel = async (target: SnoozeTarget) => {
    await perform(async () => {
      const r = await transport.send('snooze.presets', {
        locale: typeof navigator === 'undefined' ? undefined : navigator.language,
      });
      if (!mounted.current) return;
      setSnoozePresets(r.presets);
      setSnoozeTarget(target);
      setSnoozeCustom(null);
      setPinnedAction(undefined);
      setPanel('snooze');
    });
  };

  const closeSnoozePanel = () => {
    setSnoozeTarget(null);
    setSnoozeCustom(null);
    setPanel('results');
    inputRef.current?.focus();
  };

  const snoozeUntil = async (wakeAt: number) => {
    const target = snoozeTarget;
    if (!target) return;
    await perform(async () => {
      const reply = await transport.send('snooze.create', {
        wakeAt,
        ...(target.kind === 'tabs' ? { tabIds: target.tabIds } : { scope: target.scope }),
      });
      if (!mounted.current) return;
      setStatus(reply.summary);
      setSnoozeTarget(null);
      setSnoozeCustom(null);
      setSelected(new Set());
      setPanel('results');
      palette.refresh();
    });
    if (mounted.current) inputRef.current?.focus();
  };

  const choosePreset = async (preset: SnoozePresetItem | undefined) => {
    if (!preset) return;
    if (preset.at === undefined) {
      // Custom: a date and time of the person's choosing, defaulting to this time tomorrow.
      setSnoozeCustom(toLocalInputValue(Date.now() + 24 * 3_600_000));
      return;
    }
    await snoozeUntil(preset.at);
  };

  const runAction = async (id: ActionId | undefined) => {
    if (!id || !activeResult) return;
    setPanel('results');
    if (id === 'open') await openResult(activeResult);
    else if (id === 'new-tab') await openResult(activeResult, true);
    else if (id === 'beside') await openBesideResult(activeResult, false);
    else if (id === 'replace') await openBesideResult(activeResult, true);
    else if (id === 'copy') {
      // A selection with no address in it (workspaces only) copies the highlighted row's.
      const picked = targetResults();
      await copyUrlResults(picked.some(isCopyableLink) ? picked : [activeResult]);
    } else if (id === 'copy-markdown') await copyMarkdownResults(targetResults());
    else if (id === 'stash') await stashResults(targetResults());
    else if (id === 'suspend') await suspendResults(targetResults());
    else if (id === 'tags') openTagEditor();
    else if (id === 'reading' || id === 'reading-close') {
      await readingResults(targetResults(), id === 'reading-close');
    } else if (id === 'snooze') {
      const tabs = targetResults().filter((r) => r.kind === 'tab');
      const tabIds = tabs.flatMap((r) => (r.kind === 'tab' ? [r.tab.id] : []));
      if (tabIds.length === 0) {
        setStatus('Only open tabs can be snoozed.');
        return;
      }
      await openSnoozePanel({
        kind: 'tabs',
        tabIds,
        label: tabIds.length === 1 ? resultTitle(tabs[0] as RankedResult) : `${tabIds.length} tabs`,
      });
    }
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (panel !== 'results') return;
    updateInput(event.target.value, event.target.selectionStart);
    setStatus('');
  };

  const handleActionsKeyDown = async (event: KeyboardEvent<HTMLInputElement>, mod: boolean) => {
    const inSnooze = panel === 'snooze';
    const count = inSnooze ? snoozePresets.length : actions.length;
    if (event.key === 'Escape' || (mod && event.key.toLowerCase() === 'k')) {
      event.preventDefault();
      if (inSnooze) closeSnoozePanel();
      else setPanel('results');
      return;
    }
    const down = event.key === 'ArrowDown' || (event.ctrlKey && event.key.toLowerCase() === 'n');
    const up = event.key === 'ArrowUp' || (event.ctrlKey && event.key.toLowerCase() === 'p');
    if (down || up || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      if (count === 0) return;
      const delta = down ? 1 : -1;
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? count - 1
            : (actionIndex + delta + count) % count;
      setActionIndex(next);
      // The menu scrolls when it is taller than the window; the row the keys are on stays in view.
      const id = inSnooze
        ? `tagged-snooze-${snoozePresets[next]?.id}`
        : `tagged-action-${actions[next]?.id}`;
      document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
      // The first row brings the menu's heading back with it.
      if (next === 0 && menu) menu.scrollTop = 0;
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (inSnooze) await choosePreset(snoozePresets[actionIndex]);
      else await runAction(actions[actionIndex]?.id);
      return;
    }
    const editsInput =
      event.key === ' ' ||
      event.key === 'Backspace' ||
      event.key === 'Delete' ||
      (!mod && event.key.length === 1);
    if (editsInput) event.preventDefault();
  };

  const handleCommandModeKeyDown = async (
    event: KeyboardEvent<HTMLInputElement>,
    mod: boolean,
    down: boolean,
    up: boolean
  ) => {
    const keyLower = event.key.toLowerCase();
    if (mod && (keyLower === 'k' || keyLower === 'e')) {
      event.preventDefault();
      return;
    }
    if (down || up) {
      event.preventDefault();
      if (commands.length === 0 || !palette.current) return;
      highlight((activeIndex + (down ? 1 : -1) + commands.length) % commands.length);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      if (commands.length > 0) {
        event.preventDefault();
        highlight(event.key === 'Home' ? 0 : commands.length - 1);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (palette.current) await runCommand(activeCommand);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (confirm) {
        setConfirm(null);
        setStatus('Cancelled. Nothing was changed.');
      } else if (input) updateInput('', 0);
      else await closeSurface();
    }
  };

  const handleDevModeKeyDown = async (
    event: KeyboardEvent<HTMLInputElement>,
    mod: boolean,
    down: boolean,
    up: boolean
  ) => {
    const keyLower = event.key.toLowerCase();
    if (mod && (keyLower === 'k' || keyLower === 'e')) {
      event.preventDefault();
      return;
    }
    if (down || up) {
      event.preventDefault();
      if (devItems.length === 0 || !palette.current) return;
      highlight((activeIndex + (down ? 1 : -1) + devItems.length) % devItems.length);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      if (devItems.length > 0) {
        event.preventDefault();
        highlight(event.key === 'Home' ? 0 : devItems.length - 1);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (palette.current) await runDev(activeDev, mod);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (input) updateInput('', 0);
      else await closeSurface();
    }
  };

  const handleResultsNavigationKey = (
    event: KeyboardEvent<HTMLInputElement>,
    down: boolean,
    up: boolean
  ): boolean => {
    if (down || up) {
      event.preventDefault();
      if (!palette.current) {
        if (pendingNavRef.current.length < MAX_PENDING_NAV) {
          pendingNavRef.current.push({ down, shift: event.shiftKey });
        }
        return true;
      }
      if (rows === 0) return true;
      const direction = down ? 1 : -1;
      const next = event.shiftKey
        ? Math.max(0, Math.min(results.length - 1, activeIndex + direction))
        : (activeIndex + direction + rows) % rows;
      if (event.shiftKey) {
        const currentKey = activeResult?.key;
        const nextKey = results[next]?.key;
        setSelected((old) => {
          const nextSet = new Set(old);
          if (currentKey) nextSet.add(currentKey);
          if (nextKey) nextSet.add(nextKey);
          return nextSet;
        });
      }
      highlight(next);
      return true;
    }
    if (event.key === 'Home' || event.key === 'End') {
      if (results.length > 0) {
        event.preventDefault();
        highlight(event.key === 'Home' ? 0 : results.length - 1);
      }
      return true;
    }
    return false;
  };

  const handleSearchKeyDown = async (
    event: KeyboardEvent<HTMLInputElement>,
    mod: boolean,
    down: boolean,
    up: boolean
  ) => {
    const keyLower = event.key.toLowerCase();
    if (mod && keyLower === 'k') {
      event.preventDefault();
      if (activeResult && palette.current && actions.length > 0) {
        setPinnedAction(undefined);
        setPanel('actions');
      }
      return;
    }
    if (mod && keyLower === 'e') {
      event.preventDefault();
      openTagEditor();
      return;
    }
    if (mod && event.key === 'Backspace' && selected.size > 0) {
      event.preventDefault();
      await stashResults(selectedResults());
      return;
    }
    if (handleResultsNavigationKey(event, down, up)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!palette.current) return;
      if (onDoRow) openRequest(input);
      else if (event.altKey) await openBesideResult(activeResult);
      else await openResult(activeResult, mod);
      return;
    }
    // Tab is taken only when it completes something; otherwise it moves on to the buttons and links.
    if (event.key === 'Tab' && !event.shiftKey) {
      const at = event.currentTarget.selectionStart ?? input.length;
      const completion = completionAtCursor(input, at, chips);
      const commitOptions =
        completion?.kind === 'tag' && palette.suggestions[0]
          ? { completeTag: palette.suggestions[0].name }
          : completion?.kind === 'scope' && completion.candidates[0]
            ? { completeScope: completion.candidates[0] }
            : {};
      if (applyCommitResult(commitOnKey('Tab', input, at, commitOptions))) event.preventDefault();
      return;
    }
    if (event.key === ' ') {
      const pos = event.currentTarget.selectionStart ?? input.length;
      if (applyCommitResult(commitOnKey(' ', input, pos))) event.preventDefault();
      return;
    }
    if (event.key === 'Backspace' && !mod && backspaceTarget(input, chips)) {
      event.preventDefault();
      updateChips((old) => old.slice(0, -1));
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (selected.size > 0) setSelected(new Set());
      else if (input) updateInput('', 0);
      else if (chips.length > 0) updateChips([]);
      else await closeSurface();
    }
  };

  const onKeyDown = async (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (panel === 'tags' || panel === 'request') return;
    const mod = event.metaKey || event.ctrlKey;
    if (panel === 'actions' || panel === 'snooze') {
      await handleActionsKeyDown(event, mod);
      return;
    }
    const down = event.key === 'ArrowDown' || (event.ctrlKey && event.key.toLowerCase() === 'n');
    const up = event.key === 'ArrowUp' || (event.ctrlKey && event.key.toLowerCase() === 'p');
    if (mode === 'commands') {
      await handleCommandModeKeyDown(event, mod, down, up);
      return;
    }
    if (mode === 'dev') {
      await handleDevModeKeyDown(event, mod, down, up);
      return;
    }
    await handleSearchKeyDown(event, mod, down, up);
  };

  /** Keys pressed on one of the palette's buttons or links, and Tab at either end. */
  const onRootKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || panel === 'tags' || panel === 'request') return;
    if (event.key === 'Tab') {
      // In the page, Tab past the end would hand the keyboard to the page, which closes us.
      if (surface !== 'full-tab') wrapFocus(event);
      return;
    }
    if (target.matches('input:not([type="checkbox"]), textarea, select')) return;
    if (!['Escape', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    inputRef.current?.focus();
    void onKeyDown(event as unknown as KeyboardEvent<HTMLInputElement>);
  };

  /** A click on blank space leaves the keyboard with the search box, so Esc and arrows work. */
  const onBlankMouseDown = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest(INTERACTIVE) || panel !== 'results') return;
    event.preventDefault();
    inputRef.current?.focus();
  };

  const emptyMessage = computeEmptyMessage({
    loading: palette.loading,
    error: palette.error,
    mode,
    hasChips: chips.length > 0,
  });
  const escHint = computeEscHint({
    panel,
    selectedSize: selected.size,
    mode,
    input,
    chipsCount: chips.length,
    surface,
  });
  const activeDescendant =
    panel === 'snooze'
      ? snoozePresets[actionIndex]
        ? `tagged-snooze-${snoozePresets[actionIndex].id}`
        : undefined
      : panel === 'actions'
        ? actions[actionIndex]
          ? `tagged-action-${actions[actionIndex].id}`
          : undefined
        : palette.current
          ? activeDomId
          : undefined;
  const picking = mode !== 'commands' && selected.size > 0;
  const showTagSuggestions =
    mode === 'all' &&
    completionAtCursor(input, cursorForSuggest, chips)?.kind === 'tag' &&
    palette.current;

  return (
    <main
      className={`tagged-app tagged-${surface}`}
      data-testid="tagged-root"
      onKeyDown={onRootKeyDown}
      onMouseDown={onBlankMouseDown}
    >
      {surface === 'popover' ? (
        <button
          type="button"
          className="tagged-backdrop"
          aria-label="Close Tagged palette"
          onClick={() => void closeSurface()}
        />
      ) : null}
      <section className="tagged-palette" aria-label={title} ref={paletteRef}>
        <div
          className="tagged-palette-body"
          aria-hidden={panel === 'tags' ? true : undefined}
          inert={panel === 'tags'}
        >
          <h1 className={surface === 'full-tab' ? 'tagged-heading' : 'sr-only'}>{title}</h1>
          <PerformanceChip transport={transport} />
          <div className="tagged-input-wrap">
            <span className="tagged-search-icon" aria-hidden="true">
              ⌕
            </span>
            {mode !== 'commands' ? (
              <ChipList
                chips={chips}
                tagColors={palette.tagColors}
                onFlip={(index, chip) => {
                  const flipped = flipChip(chip);
                  updateChips((old) => [
                    ...new Set(old.map((item, i) => (i === index ? flipped : item))),
                  ]);
                  inputRef.current?.focus();
                }}
                onRemove={(index) => {
                  updateChips((old) => old.filter((_, i) => i !== index));
                  inputRef.current?.focus();
                }}
              />
            ) : null}
            <input
              ref={inputRef}
              {...{ 'cmdk-input': '' }}
              role="combobox"
              aria-label="Search tabs and saved pages"
              aria-expanded="true"
              aria-controls="tagged-results-list"
              aria-autocomplete="list"
              aria-activedescendant={activeDescendant}
              aria-busy={palette.loading}
              autoComplete="off"
              spellCheck={false}
              placeholder={MODE_PLACEHOLDERS[mode]}
              value={input}
              onChange={onInputChange}
              onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
              onKeyUp={(event) => setCursor(event.currentTarget.selectionStart)}
              onClick={(event) => setCursor(event.currentTarget.selectionStart)}
              onKeyDown={(event) => void onKeyDown(event)}
            />
          </div>
          {showTagSuggestions ? (
            <section className="tagged-suggestions" aria-label="Tag suggestions">
              <span>Tags</span>
              {palette.suggestions.length > 0 ? (
                palette.suggestions.map((suggestion) => (
                  <button
                    type="button"
                    key={suggestion.name}
                    className={`tg tg-${suggestion.color} tagged-tag`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => commitWithSuggestion(suggestion.name)}
                  >
                    #{suggestion.name} <span>{suggestion.count}</span>
                  </button>
                ))
              ) : (
                <span className="tagged-muted">No existing tag; Space creates a filter chip.</span>
              )}
              <span className="tagged-suggestion-hint">Tab complete · Space add chip</span>
            </section>
          ) : null}
          {mode === 'dev' ? (
            <DevPaletteList
              items={devItems}
              activeItem={activeDev}
              loading={palette.loading}
              error={palette.error}
              emptyMessage={emptyMessage}
              onRefresh={palette.refresh}
              onSelectIndex={highlight}
              onRun={(item) => void runDev(item)}
            />
          ) : mode === 'commands' ? (
            <CommandPaletteList
              commands={commands}
              activeCommand={activeCommand}
              loading={palette.loading}
              error={palette.error}
              emptyMessage={emptyMessage}
              onRefresh={palette.refresh}
              onSelectIndex={highlight}
              onRun={(cmd) => void runCommand(cmd)}
            />
          ) : (
            <ResultsPaletteList
              results={results}
              groups={groups}
              activeResult={activeResult}
              selected={selected}
              tagColors={palette.tagColors ?? {}}
              now={palette.now}
              windowName={windowName}
              loading={palette.loading}
              error={palette.error}
              emptyMessage={emptyMessage}
              onRefresh={palette.refresh}
              onSelectIndex={highlight}
              onOpen={(result, newTab) => void openResult(result, newTab)}
              onToggle={(key) => {
                toggleSelected(key);
                // A click on the box takes the focus in Chrome; typing carries on in the search.
                inputRef.current?.focus();
              }}
              onActions={(idx) => {
                highlight(idx);
                setPinnedAction(undefined);
                setPanel('actions');
              }}
            />
          )}
          {offerRequest && panel !== 'request' ? (
            <DoRow
              input={input}
              active={onDoRow}
              onActivate={() => highlight(results.length)}
              onOpen={() => openRequest(input)}
            />
          ) : null}
          {panel === 'request' ? (
            <RequestPanel
              transport={transport}
              initialText={requestText}
              onClose={() => {
                setPanel('results');
                inputRef.current?.focus();
              }}
              onSearch={(text) => {
                updateInput(text, text.length);
                inputRef.current?.focus();
              }}
              onFinished={async () => {
                if (surface !== 'full-tab') await closeSurface();
                else palette.refresh();
              }}
            />
          ) : null}
          {panel === 'actions' && actions.length > 0 ? (
            <div
              ref={setMenu}
              className="tagged-action-panel"
              onMouseDown={keepFocus}
              role="menu"
              aria-label={`Actions for ${activeResult ? resultTitle(activeResult) : 'result'}`}
            >
              <div className="tagged-action-title">
                Actions · {activeResult ? resultTitle(activeResult) : ''}
              </div>
              {actions.map((action, index) => (
                <button
                  type="button"
                  id={`tagged-action-${action.id}`}
                  key={action.id}
                  role="menuitemradio"
                  aria-checked={index === actionIndex}
                  className={index === actionIndex ? 'tagged-action-active' : ''}
                  disabled={busy}
                  onPointerMove={() => setActionIndex(index)}
                  onClick={() => void runAction(action.id)}
                >
                  <span>{action.label}</span>
                  <kbd>{action.hint}</kbd>
                </button>
              ))}
            </div>
          ) : null}
          {panel === 'snooze' && snoozeTarget ? (
            <div
              ref={setMenu}
              className="tagged-action-panel"
              onMouseDown={keepFocus}
              role="menu"
              aria-label={`Snooze ${snoozeTarget.label}`}
            >
              <div className="tagged-action-title">Snooze · {snoozeTarget.label}</div>
              {snoozeCustom === null ? (
                snoozePresets.map((preset, index) => (
                  <button
                    type="button"
                    id={`tagged-snooze-${preset.id}`}
                    key={preset.id}
                    role="menuitemradio"
                    aria-checked={index === actionIndex}
                    className={index === actionIndex ? 'tagged-action-active' : ''}
                    disabled={busy}
                    onPointerMove={() => setActionIndex(index)}
                    onClick={() => void choosePreset(preset)}
                  >
                    <span>{preset.label}</span>
                    <kbd>{preset.detail ?? ''}</kbd>
                  </button>
                ))
              ) : (
                <form
                  className="tagged-snooze-custom"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const at = new Date(snoozeCustom).getTime();
                    if (!Number.isFinite(at)) {
                      setStatus('Pick a date and time.');
                      return;
                    }
                    void snoozeUntil(at);
                  }}
                >
                  <label>
                    Wake at
                    <input
                      type="datetime-local"
                      value={snoozeCustom}
                      onChange={(event) => setSnoozeCustom(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          setSnoozeCustom(null);
                        }
                      }}
                      // biome-ignore lint/a11y/noAutofocus: the person just chose Custom
                      autoFocus
                    />
                  </label>
                  <button type="submit" disabled={busy}>
                    Snooze
                  </button>
                </form>
              )}
            </div>
          ) : null}
          {/*
           * The selection bar and the key hints share one cell, as tall as the taller of the two:
           * picking a row then moves nothing, so a second click cannot land on another row.
           */}
          <div className="tagged-foot">
            <footer
              className="tagged-footer"
              style={{ visibility: picking ? 'hidden' : undefined }}
            >
              <span>
                <kbd>↑↓</kbd> move
              </span>
              <span>
                <kbd>↵</kbd>{' '}
                {mode === 'commands' ? 'run' : mode === 'dev' ? 'apply' : 'jump / reopen'}
              </span>
              {mode === 'dev' ? (
                <span>
                  <kbd>⌘/Ctrl ↵</kbd> compare
                </span>
              ) : mode !== 'commands' ? (
                <>
                  <span>
                    <kbd>⌘/Ctrl ↵</kbd> new tab
                  </span>
                  <span>
                    <kbd>⇧ ↑↓</kbd> select
                  </span>
                  <span>
                    <kbd>⌘/Ctrl K</kbd> actions
                  </span>
                </>
              ) : null}
              <span>
                <kbd>esc</kbd> {escHint}
              </span>
              <span className="tagged-mode-hints">
                # tag &nbsp; &gt; command &nbsp; @ workspace &nbsp; ! dev
              </span>
            </footer>
            <div
              className="tagged-bulk"
              role="toolbar"
              aria-label={`${selected.size} selected`}
              style={{ visibility: picking ? undefined : 'hidden' }}
              inert={!picking}
            >
              <strong>{selected.size} selected</strong>
              <button
                type="button"
                className="btn btn-xs btn-primary"
                disabled={busy || !selectedResults().some((result) => result.kind === 'tab')}
                title="Only selected open tabs are stashed; saved pages are never treated as open tabs"
                onClick={() => void stashResults(selectedResults())}
              >
                Stash {selectedResults().filter((result) => result.kind === 'tab').length || ''}{' '}
                open
                {selectedResults().some((result) => result.kind === 'tab' && result.tab.split)
                  ? ' + split partners'
                  : ''}
              </button>
              <button
                type="button"
                className="btn btn-xs"
                disabled={busy || !selectedResults().some((result) => result.kind === 'tab')}
                title="Unload the selected open tabs from memory; they reload when opened"
                onClick={() => void suspendResults(selectedResults())}
              >
                Suspend
              </button>
              <button type="button" className="btn btn-xs" disabled={busy} onClick={openTagEditor}>
                Add tags
              </button>
              <button
                type="button"
                className="btn btn-xs"
                disabled={busy || !selectedResults().some(isCopyableLink)}
                onClick={() => void copyUrlResults(selectedResults())}
              >
                {copyUrlLabel(copyUrls(selectedResults()).length)}
              </button>
              <button
                type="button"
                className="btn btn-xs"
                disabled={busy || !selectedResults().some(isCopyableLink)}
                onClick={() => void copyMarkdownResults(selectedResults())}
              >
                Copy as Markdown
              </button>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => {
                  setSelected(new Set());
                  inputRef.current?.focus();
                }}
              >
                Clear
              </button>
            </div>
          </div>
          <output className="tagged-status" aria-live="polite">
            {backBadge > 0 ? (
              <span className="tagged-snooze-badge">
                {backBadge} {backBadge === 1 ? 'tab' : 'tabs'} back from snooze
              </span>
            ) : null}
            {busy ? 'Working…' : status}
            {undo && !busy ? (
              <button type="button" className="tagged-undo" onClick={() => void runUndo()}>
                Undo
              </button>
            ) : null}
          </output>
          {found && found.input === input ? (
            <div className="tagged-status">
              {found.elsewhere.map((e) => (
                <button
                  key={e.tabId}
                  type="button"
                  className="tagged-undo"
                  onClick={() =>
                    void perform(async () => {
                      await transport.send('results.open', {
                        target: { kind: 'tab', tabId: e.tabId },
                      });
                      if (surface !== 'full-tab') await closeSurface();
                    })
                  }
                >
                  {e.title}: open in {e.place} → jump
                </button>
              ))}
              {found.more > 0 ? (
                <button
                  type="button"
                  className="tagged-undo"
                  onClick={() => {
                    // A thread's rows come from a command; a workspace's from its result row.
                    void (parseOpenThreadId(found.id) !== null
                      ? runCommand({ id: found.id } as PaletteCommandItem, true)
                      : openWorkspaceResult(found.id, false, true));
                  }}
                >
                  Add them ({found.more})
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {panel === 'tags' ? (
          <TagEditor
            targets={panelTargets}
            skippedCount={panelSkipped}
            transport={transport}
            busy={busy}
            error={tagEditorError}
            onClearError={() => setTagEditorError('')}
            onAdd={(name) => addTagToTargets(panelTargets, name, panelSkipped)}
            onClose={() => {
              setTagEditorError('');
              setPanelSkipped(0);
              setPanel('results');
            }}
          />
        ) : null}
      </section>
    </main>
  );
}
