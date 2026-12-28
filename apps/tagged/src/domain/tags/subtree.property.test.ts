import 'fake-indexeddb/auto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { createInMemoryLockManager } from '../../platform/locks';
import { expectNoDanglingTags } from '../../test-support/tag-invariants';
import { looseKey, mergeDuplicates, readMergeUndos, undoMerge } from '../context/duplicates';
import { answerOffer, recordCorrection } from '../context/learned';
import { TaggedDb } from '../db';
import { saveWorkspace } from '../workspaces/store';
import { movedName, sameTag, tagCovers, termName } from './match';
import { fold } from './names';
import { applyChange, type RuleTags, readPending, type TagChange, undoChange } from './subtree';
import { tagPage, untagPage } from './tags';

/**
 * Random rename, merge, delete, tag, untag, new-workspace, duplicate-page merge and Undo sequences.
 * A page folded into another by a merge counts as its own while that merge can be undone. After
 * every step no page, or page a merge Undo would put back,
 * refers to a missing tag, no workspace, site rule or learned replacement is left naming
 * nothing, and no page has fewer tags than it should.
 */
const NAMES = ['a', 'b', 'c', 'a/b', 'a/b/c', 'b/c', 'A', 'x/b'];
const PAGES = [0, 1, 2];
const url = (p: number, dup = false) => `${dup ? 'http://www.' : 'https://'}example.com/${p}`;

const name = fc.constantFrom(...NAMES);
const page = fc.constantFrom(...PAGES);
const command = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ do: fc.constant('tag' as const), page, name, dup: fc.boolean() }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('merge' as const), page }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('unmerge' as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('untag' as const), page, name }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('rename' as const), name, to: name }) },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('delete' as const),
      name,
      scope: fc.constantFrom('only' as const, 'all' as const),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('workspace' as const), name }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('undo' as const) }) }
);

interface Last {
  change: TagChange;
  before: Array<Set<string>>;
  untagged: Set<string>;
  added: Set<string>;
  /** Taken off one copy of a page and put on its duplicate: there under its new or old name. */
  moved: Set<string>;
  leftovers: Set<string>;
}

let runs = 0;

type Command = typeof command extends fc.Arbitrary<infer T> ? T : never;

async function run(commands: Command[]): Promise<void> {
  const db = new TaggedDb(`property-${runs++}`);
  try {
    let rules: RuleTags[] = [];
    let last: Last | undefined;
    let ws = 0;
    let now = 1;
    const clock = { now: () => now };
    const names = async () => (await db.tags.toArray()).map((t) => t.name);
    const deps = {
      api: createFakeChromeApi({ autoLoad: false }),
      db,
      locks: createInMemoryLockManager(),
      now: () => now,
      isPrivate: () => false,
    };
    const state = async () => {
      const byId = new Map((await db.tags.toArray()).map((t) => [t.id, t.key]));
      const folded = (await readMergeUndos(db)).flatMap((u) => u.losers);
      const rows = [...(await db.pages.toArray()), ...folded];
      return PAGES.map(
        (p) =>
          new Set(
            rows
              .filter((r) => looseKey(r.url) === looseKey(url(p)))
              .flatMap((r) => r.tagIds.map((id) => byId.get(id) as string))
          )
      );
    };
    // The site-rule half of a change, as `finishTagChange` would write it.
    const finish = async () => {
      for (const edit of (await readPending(db))?.rules ?? []) {
        rules = rules.map((r) => (r.id === edit.id ? { ...r, tags: edit.after } : r));
      }
      await db.meta.delete('tags.pending');
    };

    // Start with something for workspaces, rules and learned rules to name.
    await tagPage(db, { url: url(0) }, ['a', 'a/b'], clock);
    await tagPage(db, { url: url(1) }, ['b', 'c'], clock);
    await tagPage(db, { url: url(0, true) }, ['c'], clock);
    await tagPage(db, { url: url(1, true) }, ['a/b/c'], clock);
    await saveWorkspace(db, { name: 'W', color: 'blue', include: ['a', '=#b'], exclude: ['c'] }, 1);
    rules = [{ id: 'r', tags: ['a/b', 'b'] }];
    for (const n of [0, 1]) {
      await recordCorrection(
        db,
        { kind: 'tag', url: `https://learn.test/${n}`, value: 'x', replacement: 'a/b' },
        n
      );
    }
    await answerOffer(db, 'tag|learn.test|x', true, 3);

    const terms = async () => [
      ...(await db.workspaces.toArray()).flatMap((w) => [...w.include, ...w.exclude]),
      ...rules.flatMap((r) => r.tags),
      ...(await db.learned.toArray()).flatMap((r) => (r.replacement ? [r.replacement] : [])),
    ];
    const covered = async (term: string) => (await names()).some((n) => tagCovers(term, n));
    // Terms left empty because their tags were moved out from under them, on purpose.
    const emptied = new Set<string>();
    // `page tag` pairs left by a rename that was undone after a merge had copied its new name to
    // the kept page. Nobody put them there, so undoing that merge may take them away.
    let leftovers = new Set<string>();

    for (const c of commands) {
      now += 1;
      const before = await state();
      // The parent a move in this step takes tags out from under.
      let movedFrom: string | undefined;
      if (c.do === 'tag') {
        await tagPage(db, { url: url(c.page, c.dup) }, [c.name], clock);
        const key = `${c.page} ${fold(c.name)}`;
        leftovers.delete(key);
        last?.leftovers.delete(key);
        if (last?.untagged.has(key) && c.dup) {
          last.moved.add(key);
        } else if (last && !last.untagged.delete(key) && !before[c.page]?.has(fold(c.name))) {
          last.added.add(key);
        }
      } else if (c.do === 'merge') {
        const keys = (await db.pages.toArray())
          .filter((r) => looseKey(r.url) === looseKey(url(c.page)))
          .map((r) => r.key);
        await mergeDuplicates(deps, keys);
        const after = await state();
        for (const p of PAGES) {
          for (const n of before[p] as Set<string>)
            expect([...(after[p] as Set<string>)]).toContain(n);
        }
      } else if (c.do === 'unmerge') {
        const newest = (await readMergeUndos(db)).at(-1);
        if (!newest) continue;
        await undoMerge(deps, newest.id);
        const after = await state();
        for (const p of PAGES) {
          for (const n of before[p] as Set<string>) {
            if (!leftovers.has(`${p} ${n}`)) expect([...(after[p] as Set<string>)]).toContain(n);
          }
        }
      } else if (c.do === 'untag') {
        const done = await untagPage(db, url(c.page), c.name, clock);
        const key = `${c.page} ${fold(c.name)}`;
        if (done) last?.moved.delete(key);
        if (done && last && !last.added.delete(key)) last.untagged.add(key);
      } else if (c.do === 'workspace') {
        if (!(await names()).some((n) => sameTag(n, c.name))) continue;
        ws += 1;
        await saveWorkspace(
          db,
          { name: `n${ws}`, color: 'blue', include: [c.name], exclude: [c.name] },
          now
        );
      } else if (c.do === 'undo') {
        const record = await undoChange(db, now, rules);
        await finish();
        if (!record) continue;
        const after = await state();
        const live = (await names()).map(fold);
        const { change } = last as Last;
        leftovers = new Set((last as Last).leftovers);
        if (change.op === 'rename') movedFrom = change.to;
        for (const p of PAGES) {
          const expected = new Set<string>();
          for (const n of (last as Last).before[p] as Set<string>) {
            const final =
              change.op === 'rename' ? fold(movedName(n, change.name, change.to) ?? n) : n;
            if (!(last as Last).untagged.has(`${p} ${final}`)) expected.add(n);
          }
          for (const key of (last as Last).added) {
            const [at, n] = key.split(' ') as [string, string];
            if (Number(at) !== p) continue;
            const back =
              live.includes(n) || change.op !== 'rename'
                ? n
                : fold(movedName(n, change.to, change.name) ?? n);
            expected.add(back);
          }
          for (const n of expected) expect([...(after[p] as Set<string>)]).toContain(n);
          for (const key of (last as Last).moved) {
            const [at, n] = key.split(' ') as [string, string];
            if (Number(at) !== p) continue;
            const old =
              change.op === 'rename' ? fold(movedName(n, change.to, change.name) ?? n) : n;
            expect(
              [n, old].some((x) => after[p]?.has(x)),
              `${n} or ${old}`
            ).toBe(true);
          }
          for (const n of after[p] as Set<string>) {
            if (!expected.has(n)) leftovers.add(`${p} ${n}`);
          }
        }
        last = undefined;
      } else {
        const change: TagChange =
          c.do === 'rename'
            ? { op: 'rename', name: c.name, to: c.to }
            : { op: 'delete', name: c.name, scope: c.scope };
        let done: Awaited<ReturnType<typeof applyChange>>;
        try {
          done = await applyChange(db, change, now, { rules });
        } catch {
          continue; // a refused move changes nothing
        }
        await finish();
        if (change.op === 'rename' && done) movedFrom = change.name;
        const after = await state();
        for (const p of PAGES) {
          const expected = [...(before[p] as Set<string>)].flatMap((n) => {
            if (change.op === 'rename') {
              return [fold(movedName(n, change.name, change.to) ?? n)];
            }
            const gone =
              change.scope === 'all' ? tagCovers(change.name, n) : sameTag(change.name, n);
            return gone ? [] : [n];
          });
          expect([...(after[p] as Set<string>)].sort()).toEqual([...new Set(expected)].sort());
        }
        if (done && done.moved.length > 0) {
          last = {
            change,
            before,
            untagged: new Set(),
            added: new Set(),
            moved: new Set(),
            leftovers,
          };
          // A leftover follows its tag, unless the page had the new name in its own right.
          const own = (p: string, n: string) =>
            before[Number(p)]?.has(n) && !leftovers.has(`${p} ${n}`);
          leftovers = new Set(
            [...leftovers].flatMap((key) => {
              const [p, n] = key.split(' ') as [string, string];
              const to =
                change.op === 'rename' ? fold(movedName(n, change.name, change.to) ?? n) : n;
              return to !== n && own(p, to) ? [] : [`${p} ${to}`];
            })
          );
        }
      }

      await expectNoDanglingTags(db);
      const ids = new Set((await db.tags.toArray()).map((t) => t.id));
      const snapshots = (await readMergeUndos(db)).flatMap((u) => [
        u.keeperBefore,
        u.merged,
        ...u.losers,
      ]);
      for (const s of snapshots) {
        expect(
          s.tagIds.filter((id) => !ids.has(id)),
          `merge Undo of ${s.url}`
        ).toEqual([]);
      }
      for (const term of await terms()) {
        if (await covered(term)) continue;
        const parentOfMoved =
          movedFrom !== undefined && !sameTag(term, movedFrom) && tagCovers(term, movedFrom);
        if (parentOfMoved) emptied.add(fold(term));
        expect(emptied, `${termName(term)} names nothing`).toContain(fold(term));
      }
    }
  } finally {
    await db.delete();
  }
}

describe('tag changes under random sequences', () => {
  it('a rename undone after a merge leaves nothing behind once the merge is undone', async () => {
    await run([
      { do: 'rename', name: 'a/b/c', to: 'a' },
      { do: 'merge', page: 1 },
      { do: 'undo' },
      { do: 'unmerge' },
    ]);
  });

  it('a tag taken off a page and put on its duplicate survives Undo there', async () => {
    await run([
      { do: 'rename', name: 'a/b', to: 'a' },
      { do: 'untag', page: 0, name: 'a' },
      { do: 'tag', page: 0, name: 'a', dup: true },
      { do: 'undo' },
    ]);
  });

  it('a duplicate saved again after a merge keeps the tag it was given', async () => {
    await run([
      { do: 'merge', page: 0 },
      { do: 'tag', page: 0, name: 'b/c', dup: true },
      { do: 'rename', name: 'c', to: 'b/c' },
      { do: 'undo' },
    ]);
  });

  it('a duplicate saved again after a merge gets its deleted tag back', async () => {
    await run([
      { do: 'merge', page: 1 },
      { do: 'tag', page: 1, name: 'x/b', dup: true },
      { do: 'delete', name: 'x/b', scope: 'only' },
      { do: 'undo' },
    ]);
  });

  it('and keeps it when the merge is undone first', async () => {
    await run([
      { do: 'merge', page: 0 },
      { do: 'tag', page: 0, name: 'b/c', dup: true },
      { do: 'rename', name: 'c', to: 'b/c' },
      { do: 'unmerge' },
      { do: 'undo' },
    ]);
  });

  it('never lose a tag or leave a reference to nothing', async () => {
    await fc.assert(fc.asyncProperty(fc.array(command, { maxLength: 14 }), run), {
      numRuns: Number(process.env.RUNS ?? 300),
    });
  }, 120_000);
});
