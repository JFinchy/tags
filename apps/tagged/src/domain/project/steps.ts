import { isHttpUrl } from '../url-key';

/** One thing to do on one page, in a routine such as a push to production (`tags-bazv`). */
export interface WorkspaceStep {
  id: string;
  url: string;
  title: string;
  text: string;
}

/** How the last run ended. */
export interface LastRun {
  at: number;
  done: number;
  total: number;
}

export const MAX_STEPS = 50;
export const MAX_STEP_TEXT = 200;
const MAX_TITLE = 1000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** The good steps of a stored or imported list, in order. */
export function readSteps(raw: unknown): WorkspaceStep[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  return raw.slice(0, MAX_STEPS).flatMap((row): WorkspaceStep[] => {
    if (!isRecord(row) || typeof row.url !== 'string' || !isHttpUrl(row.url)) return [];
    if (row.url.length > 8192 || typeof row.text !== 'string') return [];
    const text = row.text.trim().slice(0, MAX_STEP_TEXT);
    if (!text) return [];
    const given = typeof row.id === 'string' && /^[\w-]{1,64}$/.test(row.id) ? row.id : '';
    const id = given && !ids.has(given) ? given : globalThis.crypto.randomUUID();
    ids.add(id);
    const title = typeof row.title === 'string' ? row.title.slice(0, MAX_TITLE) : '';
    return [{ id, url: row.url, title: title || row.url, text }];
  });
}

export function readLastRun(raw: unknown): LastRun | undefined {
  if (!isRecord(raw)) return undefined;
  const { at, done, total } = raw;
  if (!isCount(at) || !isCount(done) || !isCount(total)) return undefined;
  if (at > 8_640_000_000_000_000 || total < 1 || total > MAX_STEPS || done > total)
    return undefined;
  return { at, done, total };
}
