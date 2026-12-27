import { TAB_GROUP_ID_NONE } from '../../platform/chrome-api';
import { confirmTokenValid, issueConfirmToken } from '../confirm-token';
import { workCollapseOptions } from '../settings';
import { tagPage } from '../tags';
import { sameTag } from '../tags/match';
import { normaliseTagName } from '../tags/names';
import { isHttpUrl, normalisedKey } from '../url-key';
import { ownGroups, setLink, WORKSPACE_LOCK } from './links';
import type { OpenWorkspaceDeps } from './open';
import { findByName, saveWorkspace } from './store';
import { MAX_WORKSPACE_NAME } from './types';

export type SaveGroupResult = {
  saved: boolean;
  summary: string;
  /** The name is taken: answer with this token to update that workspace instead. */
  confirm?: string;
};

/**
 * "Save group as workspace" (§7.11): tags the group's pages with the group's title and saves the
 * query `include: that tag`. The group itself is not changed. Shared groups are refused; private
 * and incognito pages are never tagged. A workspace of that name is only updated (the tag added to
 * its includes, the group linked) when the person answers the question.
 */
export function saveGroupAsWorkspace(
  deps: OpenWorkspaceDeps,
  groupId: number | undefined,
  tagDeps: Parameters<typeof tagPage>[3],
  confirm?: string
): Promise<SaveGroupResult> {
  return deps.locks.request(WORKSPACE_LOCK, async () => {
    const refuse = (summary: string) => ({ saved: false, summary });
    if (groupId === undefined || groupId === TAB_GROUP_ID_NONE) {
      return refuse('Active tab is not in a tab group.');
    }
    const group = (await ownGroups(deps.api)).find((g) => g.id === groupId);
    if (!group) return refuse('Shared and private groups cannot be saved as a workspace.');
    const name = (group.title ?? '').trim();
    const tag = normaliseTagName(name);
    if (!tag) return refuse('Name the group first.');
    if (name.length > MAX_WORKSPACE_NAME) {
      return refuse(
        `That group name is longer than ${MAX_WORKSPACE_NAME} characters; shorten it first.`
      );
    }
    const existing = await findByName(deps.db, name);
    const base = `save-group:${group.id}:${existing?.id}`;
    if (existing && !confirmTokenValid(confirm, base, deps.now())) {
      const summary = `@${existing.name} already exists. Run this again to update it with this group, or rename the group to use another name.`;
      return { saved: false, summary, confirm: issueConfirmToken(base, deps.now()) };
    }
    // Saved first: a name or length it refuses must not leave tags behind.
    const workspace = await saveWorkspace(
      deps.db,
      existing
        ? {
            ...existing,
            color: group.color,
            include: existing.include.some((n) => sameTag(n, tag))
              ? existing.include
              : [...existing.include, tag],
          }
        : { name, color: group.color, include: [tag], exclude: [] },
      deps.now(),
      existing?.id
    );
    await deps.sites.ready();
    const work = await workCollapseOptions(deps.api);
    let tagged = 0;
    for (const t of await deps.api.tabs.query({ windowId: group.windowId, groupId: group.id })) {
      const url = t.url || t.pendingUrl;
      if (!isHttpUrl(url) || deps.sites.isPrivateUrl(url)) continue;
      const page = await deps.db.pages.get(normalisedKey(url));
      const had = (await deps.db.tags.bulkGet(page?.tagIds ?? [])).flatMap((x) => (x ? [x] : []));
      const names = had.map((x) => x.name);
      if (!had.some((x) => sameTag(x.name, tag))) names.push(tag);
      await tagPage(deps.db, { url, title: t.title }, names, { ...tagDeps, work });
      tagged += 1;
    }
    await setLink(deps.api, group, workspace.id);
    return {
      saved: true,
      summary: `${existing ? 'Updated' : 'Saved'} @${workspace.name}: include #${tag} · ${tagged} ${tagged === 1 ? 'tab' : 'tabs'} tagged`,
    };
  });
}
