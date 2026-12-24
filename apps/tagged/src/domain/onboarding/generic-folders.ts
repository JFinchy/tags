/**
 * Folder names that say nothing about the pages inside. Setup never ticks them, and leaves them out
 * of the parents in a nested tag. Chrome's own top folders are recognised by where they sit, in any
 * language; this list is for everything else.
 */
const NAMES = [
  'bookmarks',
  'bookmarks bar',
  'bookmarks toolbar',
  'bookmarks menu',
  'bookmark bar',
  'favorites',
  'favorites bar',
  'favourites',
  'favourites bar',
  'other bookmarks',
  'other favorites',
  'other favourites',
  'mobile bookmarks',
  'new folder',
  'untitled',
  'untitled folder',
  'unsorted',
  'unsorted bookmarks',
  'folder',
];

const MONTH =
  '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)';

const PATTERNS = [
  // "Imported", "Imported (2)", "Imported from Safari".
  /^imported\b/,
  // "New folder (2)", "Untitled 3".
  /^(new folder|untitled( folder)?) ?\(?\d+\)?$/,
  // 2024, 2024-01, 2024-01-31, 31/01/2024.
  /^(19|20)\d\d([-./]\d{1,2}){0,2}$/,
  /^\d{1,2}[-./]\d{1,2}[-./]\d{2,4}$/,
  // "Jan 5", "5 January 2024", "March 2023".
  new RegExp(`^(\\d{1,2} )?${MONTH}\\.?( \\d{1,2})?,?( (19|20)\\d\\d)?$`),
];

export function isGenericFolderName(title: string): boolean {
  const name = title.trim().replace(/\s+/g, ' ').toLowerCase();
  // One character (or nothing), counting an emoji as one.
  if ([...name].length <= 1) return true;
  return NAMES.includes(name) || PATTERNS.some((p) => p.test(name));
}
