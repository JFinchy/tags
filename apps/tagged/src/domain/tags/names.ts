import { TAG_COLORS, type TagColor } from '../db';

/** Longest tag name the domain accepts (after normalisation). */
export const MAX_TAG_NAME_LENGTH = 200;

/** The most levels a new tag the person types may have. Older and imported deeper tags keep working. */
export const MAX_NEW_LEVELS = 3;

/**
 * Tag names: trimmed, leading `#` removed, runs of whitespace become one `-`, NFC-normalised.
 * Case is kept for display; `tagKey` folds it for identity. Returns '' for a name with nothing
 * left (callers treat that as invalid). Any other character is allowed, including `:`, unicode
 * and emoji, so `#a:b` is the tag "a:b". `/` makes a nested tag (see match.ts); spaces around it
 * are trimmed, and nothing else about slashes is changed here, so a stored name keeps its identity.
 */
export function normaliseTagName(raw: string): string {
  return (
    raw
      .normalize('NFC')
      // Invisible format characters (zero-width space/joiner, BOM, bidi marks) and control
      // characters would make two identical-looking tags different, or an "empty" tag non-empty.
      // Whitespace controls (tab, newline) survive to the whitespace rule below.
      .replace(/[\p{Cf}\p{Cc}]/gu, (c) => (/\s/u.test(c) ? c : ''))
      .trim()
      .replace(/^#+/, '')
      .trim()
      .replace(/\s*\/\s*/gu, '/')
      .replace(/\s+/gu, '-')
  );
}

/** Case-folds text for matching: NFC, lower case, NFC again (lower-casing can leave a string un-composed). */
export function fold(text: string): string {
  return text.normalize('NFC').toLowerCase().normalize('NFC');
}

/** The case-insensitive identity of a (normalised) tag name. Idempotent. */
export function tagKey(name: string): string {
  return fold(normaliseTagName(name));
}

/**
 * Deterministic colour for a tag name: FNV-1a over the case-folded name, modulo nine. Depends on
 * nothing but the name, so every device picks the same colour for the same tag.
 */
export function colorForName(name: string): TagColor {
  const bytes = new TextEncoder().encode(tagKey(name));
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return TAG_COLORS[h % TAG_COLORS.length] as TagColor;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Names as a person reads them: "Tab 2" before "Tab 10". */
export const naturalCompare = (a: string, b: string): number => collator.compare(a, b);

/** The person gave the tag something of their own, so no job's Undo may delete it. */
export const isPersonalised = (tag: { emoji?: string; about?: string; slot?: number }): boolean =>
  tag.emoji !== undefined || tag.about !== undefined || tag.slot !== undefined;
