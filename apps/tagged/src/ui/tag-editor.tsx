import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { MessageMap, PopoverTagTarget } from '../background/messages';
import type { TagColor } from '../domain/db';
import { normaliseTagName, tagKey } from '../domain/tags/names';
import { cachedSend, type PaletteTransport } from './runtime-client';

type Suggestions = MessageMap['tags.suggest']['result'];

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
  const [optionIndex, setOptionIndex] = useState(0);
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
          setOptionIndex(0);
        }
      },
      () => {
        if (alive && requestId.current === own) {
          setSuggestions([]);
          setOptionIndex(0);
        }
      }
    );
    return () => {
      alive = false;
    };
  }, [transport, queryPrefix]);

  const cleanDraft = normaliseTagName(draft);
  const matchingSuggestions = useMemo(
    () =>
      suggestions.filter((item) =>
        queryPrefix ? tagKey(item.name).startsWith(queryPrefix) : true
      ),
    [suggestions, queryPrefix]
  );
  const options = useMemo<TagOption[]>(() => {
    const list: TagOption[] = matchingSuggestions.map((item) => ({
      kind: 'existing',
      name: item.name,
      color: item.color,
      count: item.count,
    }));
    if (
      cleanDraft &&
      !matchingSuggestions.some((item) => tagKey(item.name) === tagKey(cleanDraft))
    ) {
      list.push({ kind: 'create', name: cleanDraft, color: 'green' });
    }
    return list;
  }, [matchingSuggestions, cleanDraft]);

  useEffect(() => {
    if (optionIndex >= options.length) setOptionIndex(Math.max(0, options.length - 1));
  }, [options.length, optionIndex]);

  const existingTags = [...new Set(targets.flatMap((target) => target.tagNames))];
  const activeOption = options[optionIndex];
  const submitName = activeOption?.name ?? cleanDraft;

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
        setOptionIndex((old) => (old + delta + options.length) % options.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void onAdd(submitName);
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
          setOptionIndex(0);
          setDraft(event.target.value);
          onClearError?.();
        }}
        onKeyDown={handleKeyDown}
      />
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
              onClick={() => void onAdd(option.name)}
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
          onClick={() => void onAdd(submitName)}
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
