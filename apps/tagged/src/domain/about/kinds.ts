/** What kind of page something is (`tags-7e00`, `tags-ymcc`), from its address and title alone. */
export const KINDS = [
  'Pull requests',
  'Issues and tickets',
  'Decisions',
  'Design',
  'Sites and dashboards',
  'Pages',
] as const;
export type Kind = (typeof KINDS)[number];

const PULL = /\/(pull|merge_requests|pull-requests)\/\d/;
/** A word of its own: a "quadrant" is not an ADR. */
const DECISION = /(^|[^a-z])(adrs?|decisions?)([^a-z]|$)/i;
const ISSUE_PATH = /\/issues\/\d/;
const ISSUE_HOST = /(^|\.)(linear\.app$|jira\.|atlassian\.net$)/;
const DESIGN = /(^|\.)figma\.com$/;
const SITE =
  /^(localhost|127\.0\.0\.1|\[::1\])$|(^|[.-])(staging|preview|grafana|status|dashboard)([.-]|$)|^app\.|\.(vercel|netlify)\.app$/;

/** One place for each page: the first that fits. */
export function kindOf(page: { url: string; title: string }): Kind {
  let host = '';
  let path = page.url;
  try {
    const u = new URL(page.url);
    host = u.hostname;
    path = u.pathname;
  } catch {
    // Not an address: only the title says something.
  }
  if (PULL.test(path)) return 'Pull requests';
  if (DECISION.test(path) || DECISION.test(page.title)) return 'Decisions';
  // Confluence is on the same host as Jira.
  if (ISSUE_PATH.test(path) || (ISSUE_HOST.test(host) && !path.startsWith('/wiki')))
    return 'Issues and tickets';
  if (DESIGN.test(host)) return 'Design';
  if (SITE.test(host)) return 'Sites and dashboards';
  return 'Pages';
}

/** The kinds that have pages, in order; the pages of one keep theirs. */
export function byKind<T extends { url: string; title: string }>(
  pages: readonly T[]
): Array<[Kind, T[]]> {
  const groups = new Map<Kind, T[]>(KINDS.map((k) => [k, []]));
  for (const page of pages) groups.get(kindOf(page))?.push(page);
  return [...groups].filter(([, list]) => list.length > 0);
}
