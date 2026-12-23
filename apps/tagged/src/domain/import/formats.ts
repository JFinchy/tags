/**
 * Readers for other extensions' export files. Pure: text in, links out. The file is untrusted data:
 * nothing here builds object keys from it, recurses on its depth, or trusts a field's type.
 *
 * Where each shape comes from, with dates, is written in the M5-1 bean. Tabox is read from its
 * public source and Session Buddy from its own format page. OneTab and Toby have no published
 * specification, so those two are read leniently.
 */

export const IMPORT_FORMATS = ['onetab', 'toby', 'session-buddy', 'tabox'] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

export const FORMAT_NAMES: Record<ImportFormat, string> = {
  onetab: 'OneTab',
  toby: 'Toby',
  'session-buddy': 'Session Buddy',
  tabox: 'Tabox',
};

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export interface ParsedLink {
  url: string;
  title: string;
  /** Collection, folder and group names, outermost first, as the file has them. */
  path: string[];
  labels?: string[];
  note?: string;
  createdAt?: number;
  incognito?: boolean;
}

export type ImportParseError = 'empty' | 'too-large' | 'broken-json' | 'unknown-format';

export const PARSE_ERROR_TEXT: Record<ImportParseError, string> = {
  empty: 'There is nothing to import.',
  'too-large': 'That is larger than 20 MB, so it was not read.',
  'broken-json': 'That looks like JSON but it is incomplete or damaged.',
  'unknown-format':
    'No links could be read from that. It does not look like an export from the chosen extension.',
};

export type Parsed =
  /** `unreadable`: collections, lists or folders in the file that could not be read. */
  | { ok: true; format: ImportFormat; links: ParsedLink[]; unreadable: number }
  | { ok: false; error: ImportParseError };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const objects = (v: unknown): Obj[] => list(v).filter(isObj);
/** How much of one file could not be read. */
type Bad = { n: number };
/** The objects in a container array. Anything else in it, or in its place, is counted. */
function entries(v: unknown, bad: Bad): Obj[] {
  if (v === undefined || v === null) return [];
  const found = objects(v);
  bad.n += Array.isArray(v) ? v.length - found.length : 1;
  return found;
}
/** Own properties only: a file's `__proto__` or `constructor` is data, never a lookup. */
const own = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const first = (o: Obj, ...keys: string[]): string => {
  for (const k of keys) {
    const v = str(own(o, k));
    if (v.trim()) return v;
  }
  return '';
};
const has = (o: Obj, ...keys: string[]) => keys.some((k) => Array.isArray(own(o, k)));
/** Everything under any of `keys`. An object with none of them cannot be read, and is counted. */
function children(o: Obj, keys: readonly string[], bad: Bad): Obj[] {
  if (!has(o, ...keys)) bad.n += 1;
  return keys.flatMap((k) => (Array.isArray(own(o, k)) ? entries(own(o, k), bad) : []));
}
/** Containers in a place this reader does not look into: counted, never silently dropped. */
function stray(o: Obj, keys: readonly string[], bad: Bad): void {
  bad.n += keys.filter((k) => list(own(o, k)).length > 0).length;
}
const time = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && /\D/.test(v) ? Date.parse(v) : Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

function link(
  url: unknown,
  title: unknown,
  path: readonly string[],
  extra: Partial<ParsedLink> = {}
): ParsedLink {
  return { url: str(url).trim(), title: str(title), path: path.filter((p) => p.trim()), ...extra };
}

const dated = (createdAt: number | undefined) => (createdAt === undefined ? {} : { createdAt });

// ---- Toby -------------------------------------------------------------------------------------

function tobyLists(data: unknown, bad: Bad): Array<{ group: string; list: Obj }> | undefined {
  if (!isObj(data)) return undefined;
  const lists = own(data, 'lists');
  const nested = objects(own(data, 'groups')).some((g) => Array.isArray(own(g, 'lists')));
  if (!Array.isArray(lists) && !nested) return undefined;
  const out = entries(lists, bad).map((l) => ({ group: '', list: l }));
  for (const g of entries(own(data, 'groups'), bad)) {
    if (Array.isArray(own(g, 'lists'))) {
      for (const l of entries(own(g, 'lists'), bad)) {
        out.push({ group: str(own(g, 'name')), list: l });
      }
      // A group that only names lists is fine; one holding something else is not.
    } else if (nested || Object.values(g).some(Array.isArray)) bad.n += 1;
  }
  return out;
}

function labelNames(data: Obj, holder: Obj): string[] {
  const table = own(data, 'labels');
  return [...list(own(holder, 'labels')), ...list(own(holder, 'labelIds'))].flatMap((ref) => {
    const found = typeof ref === 'string' && isObj(table) ? (own(table, ref) ?? ref) : ref;
    const name = isObj(found) ? first(found, 'title', 'name') : str(found);
    // An id that resolves to nothing is not a name worth keeping.
    const unresolved =
      typeof ref === 'string' && found === ref && Object.hasOwn(holder, 'labelIds');
    return name && !unresolved ? [name] : [];
  });
}

function toby(data: unknown, bad: Bad): ParsedLink[] | undefined {
  const lists = tobyLists(data, bad);
  if (!lists || !isObj(data)) return undefined;
  stray(data, ['cards', 'collections'], bad);
  return lists.flatMap(({ group, list: l }) => {
    const path = [group.replace(/^Import - /, ''), first(l, 'title', 'name')];
    const labels = labelNames(data, l);
    if (has(l, 'cards')) stray(l, ['tabs', 'links', 'lists', 'items'], bad);
    return children(l, ['cards'], bad).map((c) => {
      const note = first(c, 'customDescription');
      return link(own(c, 'url'), first(c, 'customTitle', 'title'), path, {
        ...(labels.length ? { labels } : {}),
        ...(note ? { note } : {}),
      });
    });
  });
}

// ---- Tabox ------------------------------------------------------------------------------------

const isTaboxCollection = (v: unknown): v is Obj =>
  isObj(v) &&
  Array.isArray(own(v, 'tabs')) &&
  ['chromeGroups', 'createdOn', 'uid'].some((k) => Object.hasOwn(v, k));

function taboxCollection(c: Obj, folder: string, bad: Bad): ParsedLink[] {
  const groups = new Map<unknown, string>();
  for (const g of objects(own(c, 'chromeGroups'))) {
    const title = str(own(g, 'title'));
    if (own(g, 'uid') !== undefined) groups.set(`u${String(str(own(g, 'uid')))}`, title);
    if (typeof own(g, 'id') === 'number') groups.set(`i${own(g, 'id') as number}`, title);
  }
  const createdAt = time(own(c, 'createdOn'));
  return children(c, ['tabs'], bad).map((t) => {
    const uid = str(own(t, 'groupUid'));
    const id = own(t, 'groupId');
    const group = (uid ? groups.get(`u${uid}`) : undefined) ?? groups.get(`i${Number(id)}`) ?? '';
    return link(own(t, 'url'), own(t, 'title'), [folder, str(own(c, 'name')), group], {
      ...dated(createdAt),
      ...(own(t, 'incognito') === true ? { incognito: true } : {}),
    });
  });
}

function tabox(data: unknown, bad: Bad): ParsedLink[] | undefined {
  if (Array.isArray(data)) {
    return data.some(isTaboxCollection)
      ? entries(data, bad).flatMap((c) => taboxCollection(c, '', bad))
      : undefined;
  }
  if (!isObj(data)) return undefined;
  if (own(data, 'type') === 'full_export' || own(data, 'type') === 'folder') {
    const names = new Map<string, string>();
    for (const f of objects(own(data, 'folders')))
      names.set(str(own(f, 'uid')), str(own(f, 'name')));
    const folder = own(data, 'folder');
    return entries(own(data, 'collections'), bad).flatMap((c) =>
      taboxCollection(
        c,
        isObj(folder) ? str(own(folder, 'name')) : (names.get(str(own(c, 'parentId'))) ?? ''),
        bad
      )
    );
  }
  if (!isTaboxCollection(data)) return undefined;
  stray(data, ['collections'], bad);
  return taboxCollection(data, '', bad);
}

// ---- Session Buddy ----------------------------------------------------------------------------

const SB_GROUPS = ['collections', 'sessions'] as const;
const SB_FOLDERS = ['folders', 'windows'] as const;
const SB_LINKS = ['links', 'tabs'] as const;

function sbLinks(nodes: Obj[], path: string[], extra: Partial<ParsedLink>): ParsedLink[] {
  return nodes.map((t) =>
    link(own(t, 'url'), own(t, 'title'), path, {
      ...extra,
      ...(own(t, 'incognito') === true ? { incognito: true } : {}),
    })
  );
}

function sbFolder(f: Obj, path: string[], extra: Partial<ParsedLink>, bad: Bad): ParsedLink[] {
  // Folders inside folders are not followed (nothing here recurses on the file's depth).
  if (has(f, ...SB_LINKS)) stray(f, SB_FOLDERS, bad);
  return sbLinks(children(f, SB_LINKS, bad), [...path, first(f, 'name', 'title')], {
    ...extra,
    ...(own(f, 'incognito') === true ? { incognito: true } : {}),
  });
}

/** Both at once: what a collection or a whole file holds, in folders and beside them. */
function sbContents(o: Obj, path: string[], extra: Partial<ParsedLink>, bad: Bad): ParsedLink[] {
  const under = (keys: readonly string[]) => keys.flatMap((k) => entries(own(o, k), bad));
  return [
    ...under(SB_FOLDERS).flatMap((f) => sbFolder(f, path, extra, bad)),
    ...sbLinks(under(SB_LINKS), path, extra),
  ];
}

function sbCollection(c: Obj, position: number, bad: Bad): ParsedLink[] {
  const name = first(c, 'name', 'title') || `session-buddy/collection-${position + 1}`;
  const extra = dated(time(own(c, 'created') ?? own(c, 'generationDateTime')));
  if (!has(c, ...SB_FOLDERS, ...SB_LINKS)) bad.n += 1;
  return sbContents(c, [name], extra, bad);
}

function sbJson(data: unknown, bad: Bad): ParsedLink[] | undefined {
  if (isObj(data)) {
    if (!has(data, ...SB_GROUPS, ...SB_FOLDERS, ...SB_LINKS)) return undefined;
    return [
      ...SB_GROUPS.flatMap((k) => entries(own(data, k), bad)).flatMap((c, i) =>
        sbCollection(c, i, bad)
      ),
      ...sbContents(data, [], {}, bad),
    ];
  }
  const items = objects(data);
  const collections = items.some((i) => has(i, ...SB_FOLDERS));
  if (collections || items.some((i) => has(i, ...SB_LINKS))) {
    return entries(data, bad).flatMap((c, i) =>
      collections ? sbCollection(c, i, bad) : sbFolder(c, [], {}, bad)
    );
  }
  return items.some((i) => typeof own(i, 'url') === 'string')
    ? sbLinks(entries(data, bad), [], {})
    : undefined;
}

/** RFC 4180 rows: quoted fields may hold commas, quotes (doubled) and line breaks. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] as string;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) rows.push([...row, field]);
  return rows;
}

const csvHeader = (text: string): string[] =>
  (csvRows(text.slice(0, 2000).split(/\r\n?|\n/, 1)[0] ?? '')[0] ?? []).map((h) =>
    h.trim().toLowerCase()
  );

function sbCsv(text: string): ParsedLink[] | undefined {
  const header = csvHeader(text);
  const url = header.indexOf('url');
  if (url < 0) return undefined;
  const at = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const collection = at('collection', 'session');
  const folder = at('folder', 'window');
  const title = at('title');
  return csvRows(text)
    .slice(1)
    .filter((r) => r.some((v) => v !== ''))
    .map((r) =>
      // With the one column, a comma is part of the address.
      link(header.length === 1 ? r.join(',') : r[url], r[title], [
        r[collection] ?? '',
        r[folder] ?? '',
      ])
    );
}

/** `scheme:something` with no spaces. Whether the scheme is safe is decided later. */
const looksLikeUrl = (s: string): boolean => /^[a-z][a-z0-9+.-]*:\S+$/i.test(s);

/** A CSV with another separator, which is not read: its rows are not addresses. */
function foreignCsv(text: string): boolean {
  const fields = (text.split(/\r\n?|\n/, 1)[0] ?? '')
    .split(/[;\t]/)
    .map((f) => f.replaceAll('"', '').trim().toLowerCase());
  return fields.length > 1 && fields.includes('url') && !fields.some((f) => f.includes('://'));
}

/** OneTab's `URL | Title` line, other than as the title above an address. */
function hasBarLines(text: string): boolean {
  const lines = text.split(/\r\n?|\n/).map((l) => l.trim());
  return lines.some(
    (l, i) => /^[a-z][a-z0-9+.-]*:\/\/\S+ \|( |$)/i.test(l) && !looksLikeUrl(lines[i + 1] ?? '')
  );
}

/**
 * Session Buddy's text formats: URL lists, title/URL pairs, and indented collection > folder >
 * URL trees. A line that is not an address names the group under it (deeper indent) or titles the
 * address after it (same indent). Anything else is passed on as an unusable line, so it is counted.
 */
function sbText(text: string): ParsedLink[] {
  const lines = text
    .split(/\r\n?|\n/)
    .map((raw) => ({ indent: raw.length - raw.trimStart().length, text: raw.trim() }))
    .filter((l) => l.text !== '');
  const out: ParsedLink[] = [];
  const stack: Array<{ indent: number; name: string }> = [];
  let title: { indent: number; text: string } | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as { indent: number; text: string };
    while (
      stack.length > 0 &&
      (stack[stack.length - 1] as { indent: number }).indent >= line.indent
    ) {
      stack.pop();
    }
    const next = lines[i + 1];
    if (looksLikeUrl(line.text)) {
      const named = title?.indent === line.indent ? title.text : '';
      out.push(
        link(
          line.text,
          named === 'Untitled' ? '' : named,
          stack.map((s) => s.name)
        )
      );
      title = undefined;
    } else if (next && next.indent > line.indent && stack.length < 8) {
      stack.push({ indent: line.indent, name: line.text });
    } else if (next && next.indent === line.indent && looksLikeUrl(next.text)) {
      title = line;
    } else out.push(link(line.text, '', []));
  }
  return out;
}

// ---- OneTab -----------------------------------------------------------------------------------

/** `URL | Title` per line; a blank line ends a group. OneTab's text export names no group. */
function oneTab(text: string): ParsedLink[] {
  const groups: ParsedLink[][] = [[]];
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line) {
      if ((groups[groups.length - 1] as ParsedLink[]).length > 0) groups.push([]);
      continue;
    }
    const bar = line.indexOf(' | ');
    const url = bar < 0 ? line.replace(/\s\|$/, '') : line.slice(0, bar);
    (groups[groups.length - 1] as ParsedLink[]).push(
      link(url, bar < 0 ? '' : line.slice(bar + 3).trim(), [])
    );
  }
  const used = groups.filter((g) => g.length > 0);
  return used.flatMap((g, i) => {
    const path = used.length === 1 ? ['onetab'] : ['onetab', `group-${i + 1}`];
    return g.map((l) => ({ ...l, path }));
  });
}

// ---- detection --------------------------------------------------------------------------------

const JSON_READERS = { toby, tabox, 'session-buddy': sbJson } as const;

function detectText(text: string): ImportFormat | undefined {
  const header = csvHeader(text);
  if (header.includes('url')) return 'session-buddy';
  const lines = text.slice(0, 200_000).split(/\r\n?|\n/);
  const filled = lines.filter((l) => l.trim() !== '');
  if (filled.some((l) => /^[a-z][a-z0-9+.-]*:\S+ \|( |$)/i.test(l))) return 'onetab';
  if (filled.some((l) => /^\s+\S/.test(l))) return 'session-buddy';
  // Without OneTab's bar, a list of addresses (with or without titles) is Session Buddy's.
  return filled.some((l) => looksLikeUrl(l.trim())) ? 'session-buddy' : undefined;
}

function parseJson(data: unknown, chosen: ImportFormat | undefined): Parsed {
  // Tabox before Session Buddy: both have `tabs`, only Tabox marks its collections.
  const order = chosen ? [chosen] : (['toby', 'tabox', 'session-buddy'] as const);
  for (const format of order) {
    if (format === 'onetab') continue;
    const bad: Bad = { n: 0 };
    const links = JSON_READERS[format](data, bad);
    // A file of which nothing was read is a shape we do not know, never "nothing to import".
    if (links && links.length > 0) return { ok: true, format, links, unreadable: bad.n };
  }
  return { ok: false, error: 'unknown-format' };
}

export function parseImport(input: string, chosen?: ImportFormat): Parsed {
  if (
    input.length > MAX_IMPORT_BYTES ||
    (input.length > MAX_IMPORT_BYTES / 3 &&
      new TextEncoder().encode(input).length > MAX_IMPORT_BYTES)
  ) {
    return { ok: false, error: 'too-large' };
  }
  const text = input.replace(/^\uFEFF/, '');
  if (text.trim() === '') return { ok: false, error: 'empty' };
  if (/^\s*[[{]/.test(text)) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, error: 'broken-json' };
    }
    return parseJson(data, chosen);
  }
  const format = chosen ?? detectText(text);
  let links: ParsedLink[] | undefined;
  // Read in the wrong way, a CSV or the other extension's lines would import junk addresses.
  const csv = csvHeader(text).includes('url');
  if (foreignCsv(text)) links = undefined;
  else if (format === 'onetab' && !csv) links = oneTab(text);
  else if (format === 'session-buddy') {
    links = sbCsv(text) ?? (hasBarLines(text) ? undefined : sbText(text));
  }
  return format && links && links.length > 0
    ? { ok: true, format, links, unreadable: 0 }
    : { ok: false, error: 'unknown-format' };
}
