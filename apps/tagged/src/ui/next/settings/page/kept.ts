import { type Dispatch, type SetStateAction, useEffect, useState } from 'react';

const PREFIX = 'tagged.draft.';
/** A pasted export can be huge: past this it is not kept, and only has to be pasted again. */
const MOST = 500_000;

export function readDraft<T>(key: string): T | undefined {
  try {
    const text = sessionStorage.getItem(PREFIX + key);
    return text === null ? undefined : (JSON.parse(text) as T);
  } catch {
    return undefined;
  }
}
/** `undefined` forgets it. Only this tab has it, and it goes when the tab is closed. */
export function writeDraft(key: string, value: unknown): void {
  try {
    const text = value === undefined ? undefined : JSON.stringify(value);
    if (text === undefined || text.length > MOST) sessionStorage.removeItem(PREFIX + key);
    else sessionStorage.setItem(PREFIX + key, text);
  } catch {
    // Full or not allowed: a reload then loses the edit, as before.
  }
}
export function forgetDrafts(): void {
  for (const key of ['bookmarks', 'folders', 'paste']) writeDraft(key, undefined);
}

/** State that is still there after the page is loaded again. */
export function useKept<T>(key: string, initial: T): readonly [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readDraft<T>(key) ?? initial);
  useEffect(() => writeDraft(key, value), [key, value]);
  return [value, setValue];
}
