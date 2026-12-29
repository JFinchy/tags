import { useEffect, useMemo, useRef, useState } from 'react';
import type { TagColor } from '../../../domain/db';
import {
  extractSingleEmoji,
  searchEmojiCatalog,
  suggestEmojiForName,
} from '../../../domain/tags/emoji';
import { Button } from '../parts';

interface EmojiPickerProps {
  name: string;
  color: TagColor;
  /** `undefined` = inherit suggestion (none chosen yet); `''` = explicitly no emoji. */
  value: string | undefined;
  onChange: (emoji: string | undefined) => void;
}

/** The emoji the picker shows, which is the one to save. */
export const shownEmoji = (name: string, value: string | undefined): string =>
  value ?? suggestEmojiForName(name, 1)[0] ?? '';

/**
 * Shared emoji picker for tags and workspaces (`tags-54nb`).
 * Suggests emoji from the name, supports searching the catalog, pasting any multi-codepoint
 * emoji (ZWJ/flags), and clearing with "No emoji" (which stays off across renames).
 */
export function EmojiPicker({ name, color, value, onChange }: EmojiPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      searchRef.current?.focus();
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus();
    }
  }, [open]);

  const suggested = useMemo(() => suggestEmojiForName(name, 4), [name]);
  const shown = shownEmoji(name, value);
  const catalog = useMemo(() => searchEmojiCatalog(query), [query]);
  const pasted = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return undefined;
    return extractSingleEmoji(trimmed);
  }, [query]);

  return (
    <div className="emoji-picker">
      <div className="emoji-line">
        <span
          className={`face lg c-${color}`}
          data-part="face"
          role="img"
          aria-label={shown || 'No emoji'}
        >
          {shown}
        </span>
        <button
          type="button"
          className="btn"
          data-part="button"
          ref={triggerRef}
          onClick={() => setOpen((v) => !v)}
        >
          Choose an emoji
        </button>
        {suggested
          .filter((e) => e !== shown)
          .map((e) => (
            <button
              key={e}
              type="button"
              className="emoji-chip"
              aria-label={`Use ${e}`}
              onClick={() => onChange(e)}
            >
              {e}
            </button>
          ))}
        {shown ? (
          <button
            type="button"
            className="link small"
            data-part="link"
            onClick={() => onChange('')}
          >
            No emoji
          </button>
        ) : null}
      </div>

      {open ? (
        <div
          className="emoji-pop"
          role="dialog"
          aria-label="Emoji picker"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <div className="field" data-part="field">
            <input
              ref={searchRef}
              type="text"
              aria-label="Find an emoji"
              placeholder="Find one, or paste any emoji"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {pasted ? (
            <div className="emoji-own">
              <Button
                onClick={() => {
                  onChange(pasted);
                  setOpen(false);
                  setQuery('');
                }}
              >
                Use {pasted}
              </Button>
            </div>
          ) : null}
          <div className="emoji-grid">
            {catalog.map(([emoji, words]) => (
              <button
                key={emoji}
                type="button"
                className="emoji-cell"
                aria-label={words[0]}
                title={words[0]}
                onClick={() => {
                  onChange(emoji);
                  setOpen(false);
                  setQuery('');
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
