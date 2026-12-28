import type { RankedResult } from '../palette';
import { readLookSettings } from '../settings/look-settings';
import { buildTabList, type TabListDeps, type TabListItem } from '../tabs/list';
import { OMNIBOX_LIMIT, type OmniboxResult } from './suggestions';

function resultOf(t: TabListItem): RankedResult {
  const { key, url, title, tags: tagNames } = t;
  if (t.tabId !== undefined) {
    const tab = {
      id: t.tabId,
      url,
      title,
      ...(t.windowId === undefined ? {} : { windowId: t.windowId }),
      ...(t.asleep ? { suspended: true } : {}),
    };
    return { kind: 'tab', key, tab: tab as never, archived: false, tagNames };
  }
  const page = { key, url, title, tagIds: [], createdAt: 0, updatedAt: t.lastUsed, retrievals: 0 };
  return { kind: 'archive', key, page, tagNames, shelved: false, score: 0 };
}

/**
 * What the address bar finds in the new interface (`tags-qqed`): the dialog's own list for the
 * same words, in the dialog's order, without what is private or put away while presenting.
 * A day in the words ("yesterday") finds what was used then, earlier sessions included.
 * `>`, `@` and `!` are for the dialog, which Enter opens with them.
 */
export async function searchLikeDialog(deps: TabListDeps, text: string): Promise<OmniboxResult[]> {
  const query = text.trim();
  if (!query || /^[>@!]/.test(query)) return [];
  const { sort } = await readLookSettings(deps.api);
  const {
    open,
    saved,
    seen = [],
  } = await buildTabList(deps, { query, sort, savedLimit: OMNIBOX_LIMIT });
  return [
    ...[...open, ...saved].map(resultOf),
    ...seen.map((page): OmniboxResult => ({ kind: 'seen', key: page.key, page })),
  ];
}
