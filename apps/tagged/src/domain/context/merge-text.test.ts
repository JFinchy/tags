import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { clearDerived } from '../search/store';
import { tagPage } from '../tags';
import { normalisedKey } from '../url-key';
import {
  type HealthDeps,
  mergeDuplicates,
  purgePrivateMergeUndo,
  readMergeUndos,
  undoMerge,
} from './duplicates';

// The saved text and summary of a merged-away page are moved or kept, never destroyed.
let e: ReturnType<typeof makeEnv>;
let deps: HealthDeps;
const A = 'https://a.example/doc';
const B = 'http://www.a.example/doc/?utm_source=x';
const a = normalisedKey(A);
const b = normalisedKey(B);

beforeEach(async () => {
  e = makeEnv();
  deps = { api: e.api, db: e.db, locks: e.locks, now: e.now, isPrivate: () => false };
  // A wins: https and tagged.
  await tagPage(e.db, { url: A }, ['one'], { now: e.now });
  await tagPage(e.db, { url: B }, [], { now: e.now });
});
afterEach(() => e.close());

const excerpt = (key: string, text: string, capturedAt: number) =>
  e.db.excerpts.put({ key, text, capturedAt });
const summary = (key: string, text: string, createdAt: number) =>
  e.db.summaries.put({ key, text, createdAt, hash: `h-${text}` });
/** The page hook drops derived rows after its transaction, without being awaited. */
const settle = () => new Promise((done) => setTimeout(done, 20));
async function merge() {
  const r = await mergeDuplicates(deps, [a, b]);
  expect(r).toMatchObject({ status: 'merged', keptKey: a });
  await settle();
  return (r as { undoId: string }).undoId;
}
const undo = async (id: string) => {
  await undoMerge(deps, id);
  await settle();
};
const texts = async () => ({
  excerpts: (await e.db.excerpts.toArray()).map((r) => [r.key, r.text]).sort(),
  summaries: (await e.db.summaries.toArray()).map((r) => [r.key, r.text]).sort(),
});

describe('merging duplicates keeps saved text and summaries', () => {
  it('moves them to a kept page that has none, and Undo moves them back', async () => {
    await excerpt(b, 'text b', 10);
    await summary(b, 'sum b', 11);
    const id = await merge();
    expect(await texts()).toEqual({ excerpts: [[a, 'text b']], summaries: [[a, 'sum b']] });
    await undo(id);
    expect(await texts()).toEqual({ excerpts: [[b, 'text b']], summaries: [[b, 'sum b']] });
  });

  it('keeps the newer one, and Undo gives each page its own again', async () => {
    await excerpt(a, 'old a', 10);
    await summary(a, 'sum old a', 10);
    await excerpt(b, 'new b', 20);
    await summary(b, 'sum new b', 20);
    const id = await merge();
    expect(await texts()).toEqual({ excerpts: [[a, 'new b']], summaries: [[a, 'sum new b']] });
    await undo(id);
    expect(await texts()).toEqual({
      excerpts: [
        [a, 'old a'],
        [b, 'new b'],
      ].sort(),
      summaries: [
        [a, 'sum old a'],
        [b, 'sum new b'],
      ].sort(),
    });
  });

  it('keeps the kept page’s own text when that is newer', async () => {
    await excerpt(a, 'new a', 30);
    await summary(a, 'sum new a', 30);
    await excerpt(b, 'old b', 20);
    await summary(b, 'sum old b', 20);
    await merge();
    expect(await texts()).toEqual({ excerpts: [[a, 'new a']], summaries: [[a, 'sum new a']] });
  });

  it('Undo leaves text captured again after the merge', async () => {
    await excerpt(b, 'text b', 10);
    await summary(b, 'sum b', 10);
    const id = await merge();
    await excerpt(a, 'fresh', 99);
    await summary(a, 'sum fresh', 99);
    await undo(id);
    expect(await texts()).toEqual({
      excerpts: [
        [a, 'fresh'],
        [b, 'text b'],
      ].sort(),
      summaries: [
        [a, 'sum fresh'],
        [b, 'sum b'],
      ].sort(),
    });
  });

  it('a snooze of a merged-away page is the same after the merge and after Undo', async () => {
    const snooze = {
      id: 's',
      wakeAt: 5,
      createdAt: 1,
      sessionId: 'x',
      status: 'sleeping' as const,
      items: [{ url: B, title: 'b', pinned: false, index: 0 }],
    };
    await e.db.snoozes.put(snooze);
    const id = await merge();
    expect(await e.db.snoozes.toArray()).toEqual([snooze]);
    await undo(id);
    expect(await e.db.snoozes.toArray()).toEqual([snooze]);
  });

  it('deleting the captured text also takes it out of the Undo record', async () => {
    await excerpt(b, 'secret words', 10);
    await summary(b, 'secret summary', 10);
    const id = await merge();
    await clearDerived(e.db);
    expect(JSON.stringify(await readMergeUndos(e.db))).not.toContain('secret');
    await undo(id);
    expect(await e.db.pages.count()).toBe(2);
    expect(await texts()).toEqual({ excerpts: [], summaries: [] });
  });

  it('a site turning private drops the text held for Undo', async () => {
    await excerpt(b, 'secret words', 10);
    await merge();
    await purgePrivateMergeUndo(e.db, (url) => url.includes('a.example'));
    expect(await readMergeUndos(e.db)).toEqual([]);
  });
});
