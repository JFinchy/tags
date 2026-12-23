/**
 * Embeds what is missing or stale. The database is the queue, so a run that dies half-way resumes,
 * running twice changes nothing, and only changed text is embedded again.
 */
import Dexie from 'dexie';
import type { PageMeta, TaggedDb } from '../db';
import { resolveArchive } from '../palette';
import { sha256Hex } from './download';
import { MODEL_ID } from './model';
import {
  bumpRevision,
  deleteDerived,
  droppable,
  givenUp,
  readFailures,
  readGeneration,
  writeFailures,
} from './store';
import { embedText } from './text';

export type Embed = (texts: string[]) => Promise<Float32Array[]>;

export interface BackfillDeps {
  db: TaggedDb;
  embed: Embed;
  isPrivate: (url: string) => boolean;
  isLowPower: () => boolean;
  /** Whether Meaning search is still turned on. */
  isOn: () => Promise<boolean>;
  /** Name and description of the site rule matching a URL. */
  describe?: (url: string) => Promise<string>;
  now: () => number;
}

interface Job {
  key: string;
  text: string;
  hash: string;
}

const encode = (s: string) => new TextEncoder().encode(s);

/** The pages that get a vector: the ones search shows (no ghosts), private ones left out. */
export async function indexable(deps: Pick<BackfillDeps, 'db' | 'isPrivate'>) {
  const [pages, tags] = await Promise.all([deps.db.pages.toArray(), deps.db.tags.toArray()]);
  return resolveArchive(pages as PageMeta[], tags).filter((r) => !deps.isPrivate(r.page.url));
}

/** What needs embedding, and which derived rows have no page left to belong to. */
export async function plan(deps: BackfillDeps): Promise<{ jobs: Job[]; orphans: string[] }> {
  const { db } = deps;
  const [pages, excerpts] = await Promise.all([indexable(deps), db.excerpts.toArray()]);
  const excerptOf = new Map(excerpts.map((e) => [e.key, e.text]));
  const have = new Map<string, string>();
  const keys: string[] = [];
  await db.embeddings.each((row) => {
    keys.push(row.key);
    if (row.model === MODEL_ID) have.set(row.key, row.hash);
  });
  const failures = await readFailures(db);
  const wanted = new Set<string>();
  const jobs: Job[] = [];
  for (const { page, tagNames } of pages) {
    wanted.add(page.key);
    const text = embedText({
      title: page.title,
      url: page.url,
      tagNames,
      note: page.note,
      site: await deps.describe?.(page.url),
      excerpt: excerptOf.get(page.key),
    });
    const hash = await sha256Hex(encode(text));
    if (have.get(page.key) === hash) continue;
    const failed = failures[page.key]?.hash === hash;
    if (!failed || !givenUp(failures, page.key)) jobs.push({ key: page.key, text, hash });
  }
  // What failed before goes last, so it never holds up the rest.
  jobs.sort((a, b) => Number(a.key in failures) - Number(b.key in failures));
  const stored = new Set([...keys, ...excerptOf.keys(), ...Object.keys(failures)]);
  const unwanted = [...stored].filter((k) => !wanted.has(k));
  const orphans = await droppable(db, unwanted, deps.isPrivate, deps.now());
  return { jobs, orphans };
}

async function write(deps: BackfillDeps, job: Job, vector: Float32Array, generation: number) {
  const { db } = deps;
  await db.transaction('rw', db.meta, db.pages, db.embeddings, async () => {
    if ((await readGeneration(db)) !== generation) return;
    // `waitFor` keeps the transaction open across the read of the switch.
    if (!(await Dexie.waitFor(deps.isOn()))) return;
    // A page deleted or made private while the model ran gets no vector.
    const page = await db.pages.get(job.key);
    if (!page || deps.isPrivate(page.url)) return;
    await db.embeddings.put({ key: job.key, model: MODEL_ID, hash: job.hash, vector });
  });
}

const current = async (deps: BackfillDeps, generation: number) =>
  (await readGeneration(deps.db)) === generation && (await deps.isOn());

export interface BackfillResult {
  /** Pages still waiting. */
  left: number;
  /** Texts the model embedded in this run. */
  embedded: number;
  /** The model's failure that ended the run. */
  error?: unknown;
}

/** Counted only if the model still answers for other text: otherwise it is not this page. */
async function blame(deps: BackfillDeps, job: Job, generation: number): Promise<boolean> {
  try {
    await deps.embed(['ok']);
  } catch {
    return false;
  }
  const { db } = deps;
  // The list is keyed by address: nothing is added for work that was stopped meanwhile.
  await db.transaction('rw', db.meta, db.pages, async () => {
    if ((await readGeneration(db)) !== generation) return;
    const page = await db.pages.get(job.key);
    if (!page || deps.isPrivate(page.url)) return;
    const failures = await readFailures(db);
    const before = failures[job.key];
    const attempts = before?.hash === job.hash ? before.attempts + 1 : 1;
    await writeFailures(db, { ...failures, [job.key]: { hash: job.hash, attempts } });
  });
  return true;
}

/** Embeds one page. Returns the error that should end the run, if any. */
async function embedOne(deps: BackfillDeps, job: Job, generation: number): Promise<unknown> {
  try {
    const [vector] = await deps.embed([job.text]);
    if (!vector) throw new Error('the model returned too few vectors');
    await write(deps, job, vector, generation);
    bumpRevision(deps.db);
    return undefined;
  } catch (error) {
    if (/model file/.test(String(error)) || !(await current(deps, generation))) return error;
    return (await blame(deps, job, generation)) ? undefined : error;
  }
}

/**
 * Runs until done, out of `budgetMs`, low power, turned off or superseded, one page at a time so
 * that stopping takes effect at the next one.
 */
export async function backfill(deps: BackfillDeps, budgetMs = 20_000): Promise<BackfillResult> {
  if (deps.isLowPower()) return { left: 0, embedded: 0 };
  const generation = await readGeneration(deps.db);
  const { jobs, orphans } = await plan(deps);
  await deleteDerived(deps.db, orphans);
  const started = deps.now();
  let done = 0;
  let embedded = 0;
  for (const job of jobs) {
    if (deps.isLowPower() || deps.now() - started >= budgetMs) break;
    if (!(await current(deps, generation))) break;
    const error = await embedOne(deps, job, generation);
    if (error) return { left: jobs.length - done, embedded, error };
    embedded += 1;
    done += 1;
  }
  return { left: jobs.length - done, embedded };
}
