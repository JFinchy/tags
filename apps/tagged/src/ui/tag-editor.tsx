import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { MessageMap, PopoverTagTarget } from '../background/messages';
import type { TagColor } from '../domain/db';
import { sameTag, segmentPrefix } from '../domain/tags/match';
import { MAX_NEW_LEVELS, normaliseTagName, tagKey } from '../domain/tags/names';
import { AiPageHelp } from './AiPageHelp';
import { cachedSend, type PaletteTransport } from './runtime-client';
import { chipProps } from './TagChip';

type Suggestions = MessageMap['tags.suggest']['result'];
type PageSuggestions = MessageMap['tags.suggestForPage']['result'];

interface TagOption {
  kind: 'existing' | 'create';
  name: string;
  color: TagColor;
  count?: number;
}

export interface TagEditorProps {
  targets: PopoverTagTarget[];
  skippedCount?: number;
  transport: PaletteTransport;
  busy: boolean;
  error?: string;
  onClearError?: () => void;
  onAdd(rawName: string): Promise<void>;
  onClose(): void;
}

function editorNavDelta(event: KeyboardEvent<HTMLInputElement>): -1 | 0 | 1 {
  const lower = event.key.toLowerCase();
  if (event.key === 'ArrowDown' || (event.ctrlKey && lower === 'n')) return 1;
  if (event.key === 'ArrowUp' || (event.ctrlKey && lower === 'p')) return -1;
  return 0;
}

export function TagEditor({
  targets,
  skippedCount = 0,
  transport,
  busy,
  error,
  onClearError,
  onAdd,
  onClose,
}: TagEditorProps) {
  const [draft, setDraft] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestions>([]);
  /** `null`: the default, the first option once something is typed and none before. */
  const [chosenIndex, setOptionIndex] = useState<number | null>(null);
  /** The person moved to an option themselves. */
  const picked = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const queryPrefix = tagKey(draft);
  useEffect(() => {
    const own = ++requestId.current;
    let alive = true;
    void cachedSend(
      transport,
      'tags.suggest',
      { prefix: queryPrefix, limit: 8 },
      `editor:${queryPrefix}`
    ).then(
      (found) => {
        if (alive && requestId.current === own) {
          setSuggestions(found);
          setOptionIndex(null);
        }
      },
      () => {
        if (alive && requestId.current === own) {
          setSuggestions([]);
          setOptionIndex(null);
        }
      }
    );
    return () => {
      alive = false;
    };
  }, [transport, queryPrefix]);

  // "Suggested" chips: tags other pages on this site carry. Only for a single page, and only while
  // the input is empty. The worker returns nothing when `tags.domainSuggestions` is off.
  const single = targets.length === 1 ? targets[0] : undefined;
  const [siteTags, setSiteTags] = useState<PageSuggestions>([]);
  useEffect(() => {
    let alive = true;
    setSiteTags([]);
    if (!single) return;
    cachedSend(
      transport,
      'tags.suggestForPage',
      { url: single.url, limit: 5 },
      `site:${single.url}`
    ).then(
      (found) => alive && setSiteTags(found),
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport, single]);
  // Site-rule default tags (§7.10): pre-filled as chips the user can remove. They replace the
  // domain-suggestion heuristic for a site that has a rule (the worker returns no suggestions then).
  const [defaults, setDefaults] = useState<string[]>([]);
  const [offered, setOffered] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    setDefaults([]);
    setOffered([]);
    if (!single) return;
    transport.send('tags.defaultsForPage', { url: single.url, title: single.title }).then(
      (r) => {
        if (!alive) return;
        const own = new Set(single.tagNames.map(tagKey));
        const fresh = (Array.isArray(r?.tags) ? r.tags : []).filter((t) => !own.has(tagKey(t)));
        setDefaults(fresh);
        setOffered(fresh);
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport, single]);
  const ownKeys = new Set(single?.tagNames.map(tagKey));
  const shownSiteTags = draft.trim()
    ? []
    : siteTags.filter((tag) => !ownKeys.has(tagKey(tag.name))).slice(0, 5);

  // What would be created: the same rules the worker applies to a new tag.
  const cleanDraft = normaliseTagName(draft).split('/').filter(Boolean).join('/');
  const tooDeep = cleanDraft.split('/').length > MAX_NEW_LEVELS;
  const matchingSuggestions = useMemo(
    () => suggestions.filter((item) => segmentPrefix(tagKey(item.name), queryPrefix)),
    [suggestions, queryPrefix]
  );
  const options = useMemo<TagOption[]>(() => {
    const list: TagOption[] = matchingSuggestions.map((item) => ({
      kind: 'existing',
      name: item.name,
      color: item.color,
      count: item.count,
    }));
    // Enter takes the first: the tag typed, existing or new. Longer tags are one arrow away.
    const exact = list.findIndex((item) => sameTag(item.name, cleanDraft));
    if (exact > 0) list.unshift(...list.splice(exact, 1));
    else if (exact < 0 && cleanDraft && !tooDeep) {
      list.unshift({ kind: 'create', name: cleanDraft, color: 'green' });
    }
    return list;
  }, [matchingSuggestions, cleanDraft, tooDeep]);

  const optionIndex = Math.min(chosenIndex ?? (cleanDraft ? 0 : -1), options.length - 1);

  const existingTags = [...new Set(targets.flatMap((target) => target.tagNames))];
  const activeOption = options[optionIndex];
  const submitName = activeOption?.name ?? cleanDraft;
  // A pre-filled tag the person took off is a correction: the same one twice offers a rule.
  const reportRemoved = (added?: string) => {
    if (!single) return;
    for (const removed of offered.filter((t) => !defaults.includes(t))) {
      void transport
        .send('learned.tagCorrection', {
          url: single.url,
          removed,
          ...(added ? { added } : {}),
        })
        ?.catch(() => undefined);
    }
  };
  // A tag the person clicked, not typed.
  const choose = (name: string) => {
    reportRemoved(name);
    void onAdd(name);
  };
  // Every remaining default chip, then the typed or chosen tag, one after another.
  const submit = async (name: string) => {
    // With nothing typed or picked, the highlighted suggestion is not what they chose instead.
    reportRemoved(cleanDraft || picked.current ? name : undefined);
    const names = [...defaults, ...(name ? [name] : [])].filter(
      (n, i, all) => all.findIndex((m) => sameTag(m, n)) === i
    );
    for (const n of names) await onAdd(n);
    // Nothing typed and nothing chosen adds nothing; the caller says to type a name.
    if (names.length === 0) await onAdd(name);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    const delta = editorNavDelta(event);
    if (delta !== 0) {
      event.preventDefault();
      if (options.length > 0) {
        picked.current = true;
        const from = optionIndex < 0 && delta < 0 ? 0 : optionIndex;
        setOptionIndex((from + delta + options.length) % options.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void submit(submitName);
    }
  };

  return (
    <div className="tagged-tag-editor" role="dialog" aria-modal="true" aria-label="Add tags">
      <h2>Add tags</h2>
      <p>
        {targets.length} page{targets.length === 1 ? '' : 's'}
        {skippedCount > 0 ? ` (${skippedCount} non-http(s) skipped)` : ''} · existing tags are never
        removed
      </p>
      {existingTags.length > 0 ? (
        <div className="tagged-existing-tags">
          Existing: {existingTags.map((tag) => `#${tag}`).join(' ')}
        </div>
      ) : null}
      <input
        ref={inputRef}
        role="combobox"
        aria-label="New tag name"
        aria-expanded={options.length > 0}
        aria-controls="tagged-editor-suggestions"
        aria-autocomplete="list"
        aria-activedescendant={activeOption ? `tagged-editor-opt-${optionIndex}` : undefined}
        placeholder="#tag"
        value={draft}
        onChange={(event) => {
          setOptionIndex(null);
          picked.current = false;
          setDraft(event.target.value);
          onClearError?.();
        }}
        onKeyDown={handleKeyDown}
      />
      {defaults.length > 0 ? (
        <fieldset className="tagged-editor-site-tags" aria-label="Default tags for this site">
          <span className="tagged-muted">From a site rule</span>
          {defaults.map((name) => (
            <button
              key={name}
              type="button"
              className="tg tg-green"
              disabled={busy}
              title="Click to remove"
              aria-label={`Remove default tag ${name}`}
              onClick={() => setDefaults((old) => old.filter((n) => n !== name))}
            >
              <span title={chipProps(name).title}>{chipProps(name).text}</span> ×
            </button>
          ))}
        </fieldset>
      ) : null}
      {shownSiteTags.length > 0 ? (
        <fieldset className="tagged-editor-site-tags" aria-label="Suggested tags">
          <span className="tagged-muted">Suggested</span>
          {shownSiteTags.map((tag) => (
            <button
              key={tag.name}
              type="button"
              className={`tg tg-${tag.color}`}
              disabled={busy}
              title={tag.scope === 'host' ? 'Used on this site' : 'Used on this domain'}
              onClick={() => choose(tag.name)}
            >
              <span title={chipProps(tag.name).title}>{chipProps(tag.name).text}</span>
            </button>
          ))}
        </fieldset>
      ) : null}
      {single ? (
        <AiPageHelp
          key={single.url}
          page={single}
          transport={transport}
          busy={busy}
          onAdd={onAdd}
        />
      ) : null}
      {tooDeep && options.length === 0 ? (
        <p className="tagged-muted">A new tag can be at most {MAX_NEW_LEVELS} levels deep.</p>
      ) : null}
      {error ? (
        <p role="alert" className="tagged-editor-error">
          {error}
        </p>
      ) : null}
      {options.length > 0 ? (
        <div
          id="tagged-editor-suggestions"
          role="listbox"
          aria-label="Tag suggestions"
          className="tagged-editor-suggestions"
        >
          {options.map((option, index) => (
            <button
              key={`${option.kind}:${option.name}`}
              id={`tagged-editor-opt-${index}`}
              type="button"
              role="option"
              aria-selected={index === optionIndex}
              data-active={index === optionIndex}
              className="tagged-editor-option"
              disabled={busy}
              onPointerMove={() => setOptionIndex(index)}
              onClick={() => choose(option.name)}
            >
              <span className={`tg tg-${option.color}`}>
                {option.kind === 'create' ? `Create #${option.name}` : `#${option.name}`}
              </span>
              {option.count !== undefined ? (
                <span className="tagged-muted">{option.count}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      <div className="tagged-editor-actions">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={() => void submit(submitName)}
        >
          Add tags
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
