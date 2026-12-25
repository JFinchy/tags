/**
 * Limits of the short texts a person adds to what Tagged saves. Each reader returns the value or
 * `undefined`: a bad one in an imported file costs that field, never its row.
 */
export const MAX_ABOUT = 500;
export const MAX_PAGE_NAME = 2_000;
export const MAX_WORKSPACE_NOTE = 5_000;
/** Number keys 1 to 9 hold a tag each. */
export const TAG_SLOTS = 9;

/** One emoji, joined forms and flags included: short, no spaces, no markup. */
export const emojiOf = (v: unknown): string | undefined =>
  typeof v === 'string' && /^[^\s<>\p{Cc}]{1,16}$/u.test(v) ? v : undefined;

/** A text with something in it, at most `max` long. */
export const textOf = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length <= max && v.trim() !== '' ? v : undefined;

export const slotOf = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= TAG_SLOTS ? v : undefined;
