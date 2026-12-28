/**
 * A pile of links pasted as text (`tags-teus`): what is in it, and saving, tagging or making a
 * workspace of it as one change that one Undo takes back. No address is ever fetched, so a title
 * is a guess from the address until the page is opened.
 */
import type { RecogniseOptions } from '@tag-manager/url';
import type { PageMeta, Tag, TaggedDb } from '../db';
import { MAX_PASTE_LINKS, type PastedLink, parseLinks } from '../reading/links';
import { effectiveColors } from '../tags/match';
import { isPersonalised } from '../tags/names';
import { siteOf } from '../tags/site';
import { getTag, tagPage } from '../tags/tags';
import { isHttpUrl, matchKeyOf, normalisedKey } from '../url-key';
import { findByName, saveWorkspace } from '../workspaces/store';
import type { Workspace } from '../workspaces/types';

/** How many pages one press opens. The rest stays in the box. */
export const MAX_PILE_OPEN = 50;
export const MAX_PILE_TAGS = 20;

export interface PileLink {
  url: string;
  title: string;
  site: string;
  /** Tagged knows this page already. */
  have?: 'open' | 'saved';
}

export interface Pile {
  links: PileLink[];
  /** Left out, and only counted: private sites, and pages open in a private window only. */
  private: number;
  /** Over the most one paste takes. */
  over: PastedLink[];
}

export interface PileDeps {
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
}

/** "belem-tower" in an address is "Belem tower". */
export function titleFromUrl(url: string): string {
  const u = new URL(url);
  const last = u.pathname.split('/').filter(Boolean).at(-1) ?? '';
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // Not encoded text: shown as it is.
  }
  name = name.replace(/[-_]+/g, ' ').trim().slice(0, 200);
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : u.host;
}

/** What the text holds. `open`: the tabs of normal windows. `hidden`: keys never to be named. */
export async function readPile(
  deps: Pick<PileDeps, 'db' | 'isPrivate'>,
  text: string,
  open: ReadonlyArray<{ url: string; title: string }>,
  hidden: ReadonlySet<string>,
  work?: RecogniseOptions
): Promise<Pile> {
  const pile: Pile = { links: [], private: 0, over: [] };
  const links: PastedLink[] = [];
  for (const link of parseLinks(text).links) {
    if (deps.isPrivate(link.url) || hidden.has(normalisedKey(link.url))) pile.private += 1;
    else if (links.length < MAX_PASTE_LINKS) links.push(link);
    else pile.over.push(link);
  }
  const tabs = new Map(open.map((t) => [normalisedKey(t.url), t.title]));
  const keys = links.map((l) => normalisedKey(l.url));
  const saved = await deps.db.pages.bulkGet(keys);
  for (const [i, link] of links.entries()) {
    const key = keys[i] as string;
    const same = matchKeyOf(link.url, work);
    const page =
      saved[i] ??
      (same === undefined ? undefined : await deps.db.pages.where('matchKey').equals(same).first());
    const tab = tabs.get(key);
    pile.links.push({
      url: link.url,
      title: page?.name || page?.title || tab || link.title || titleFromUrl(link.url),
      site: siteOf(link.url) ?? new URL(link.url).host,
      ...(tab !== undefined ? { have: 'open' } : page ? { have: 'saved' } : {}),
    });
  }
  return pile;
}

/** What a change wrote, so that Undo takes back exactly that. */
export interface PileSaved {
  created: PageMeta[];
  tagged: Array<{ key: string; ids: string[] }>;
  newTags: Tag[];
  workspace?: Workspace;
  /** What to do again on redo. */
  input: PileInput;
}

export interface PileInput {
  links: Array<{ url: string; title: string }>;
  tags: string[];
  /** Name of the workspace to make of the first tag. */
  space?: { name: string; emoji?: string };
}

const pileTables = (db: TaggedDb) => [db.pages, db.tags, db.workspaces, db.reading, db.history];

/** Saves and tags the pages. `record` runs in the same transaction: all of it is there, or none. */
export function savePile(
  deps: PileDeps,
  input: PileInput,
  work: RecogniseOptions | undefined,
  record: (saved: PileSaved) => Promise<unknown>
): Promise<PileSaved> {
  const { db } = deps;
  return db.transaction('rw', pileTables(db), async () => {
    const saved: PileSaved = { created: [], tagged: [], newTags: [], input };
    const before = new Set(await db.tags.toCollection().primaryKeys());
    for (const link of input.links) {
      if (!isHttpUrl(link.url) || deps.isPrivate(link.url)) continue;
      let old: PageMeta | undefined;
      const had = await db.pages.get(normalisedKey(link.url));
      const page = await tagPage(
        db,
        had ? { url: link.url } : { url: link.url, title: link.title },
        input.tags,
        {
          now: deps.now,
          typed: true,
          ...(work ? { work } : {}),
          onExisting: (p) => {
            old = p;
          },
        }
      );
      if (!old) saved.created.push(page);
      else {
        // The same page under another address keeps its own title.
        if (page.title !== old.title) await db.pages.update(page.key, { title: old.title });
        const ids = page.tagIds.filter((id) => !(old as PageMeta).tagIds.includes(id));
        if (ids.length > 0) saved.tagged.push({ key: page.key, ids });
      }
    }
    const all = await db.tags.toArray();
    saved.newTags = all.filter((t) => !before.has(t.id));
    const first = input.tags[0];
    if (input.space && first !== undefined) {
      const tag = await getTag(db, first);
      if (!tag) throw new Error('The tag of the workspace is missing.');
      const same = await findByName(db, input.space.name);
      saved.workspace = same
        ? undefined
        : await saveWorkspace(
            db,
            {
              ...input.space,
              color: effectiveColors(all)[tag.name] ?? tag.color,
              include: [tag.name],
              exclude: [],
            },
            deps.now()
          );
      if (!saved.workspace) delete saved.workspace;
    }
    await record(saved);
    return saved;
  });
}

/** Whether anything was put on the page since, by the person or by using it. */
const untouched = (page: PageMeta, mine: ReadonlySet<string>) =>
  page.tagIds.every((id) => mine.has(id)) &&
  !page.note &&
  !page.name &&
  !page.quotes?.length &&
  page.bookmarkId === undefined &&
  page.retrievals === 0;

/** Takes back what `savePile` wrote. What was changed since stays, without the tags it got here. */
export function takeBackPile(deps: PileDeps, saved: PileSaved): Promise<{ kept: number }> {
  const { db } = deps;
  return db.transaction('rw', pileTables(db), async () => {
    let kept = 0;
    if (saved.workspace) {
      const now = await db.workspaces.get(saved.workspace.id);
      if (now && now.updatedAt === saved.workspace.updatedAt) await db.workspaces.delete(now.id);
      else if (now) kept += 1;
    }
    for (const made of saved.created) {
      const page = await db.pages.get(made.key);
      if (!page) continue;
      const mine = new Set(made.tagIds);
      if (untouched(page, mine) && !(await db.reading.get(page.key))) {
        await db.pages.delete(page.key);
        continue;
      }
      kept += 1;
      const tagIds = page.tagIds.filter((id) => !mine.has(id));
      await db.pages.update(page.key, { tagIds, updatedAt: deps.now() });
    }
    for (const { key, ids } of saved.tagged) {
      const page = await db.pages.get(key);
      if (!page) continue;
      const tagIds = page.tagIds.filter((id) => !ids.includes(id));
      await db.pages.update(key, { tagIds, updatedAt: deps.now() });
    }
    const workspaces = await db.workspaces.toArray();
    for (const made of saved.newTags) {
      const tag = await db.tags.get(made.id);
      if (!tag || isPersonalised(tag)) continue;
      const named = workspaces.some((w) => [...w.include, ...w.exclude].includes(tag.name));
      if (named || (await db.pages.where('tagIds').equals(tag.id).count()) > 0) continue;
      await db.tags.delete(tag.id);
    }
    return { kept };
  });
}
