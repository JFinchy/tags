import { recogniseWorkObject, type WorkObject } from '@tag-manager/url';
import type { ChromeApi } from '../../platform/chrome-api';
import { readDeveloperSettings } from '../settings/developer-settings';
import { MAX_TAG_NAME_LENGTH, normaliseTagName } from '../tags/names';
import type { SiteLookup } from './registry';

/**
 * Auto-tags (reset proposal §7.17): stashing a PR adds `#pr` and `#repo/{owner}/{repo}`, a
 * ticket adds its key (`#ENG-142`). Pure computation in `autoTagNames`; the gates live in
 * `createDefaultTagsFor` — the built-in Sites rule's `autoTags` field (§7.10, most specific
 * rule wins), then the Developer master switch and auto-tags toggle (§7.9, both on by default).
 * Tags are merged with the site rule's static `defaultTags`, never replacing them.
 *
 * `#repo/{owner}/{repo}` goes through the M1 tag-name hygiene (`normaliseTagName`): case is
 * kept for display and folded for identity, whitespace would become `-`, and a name over
 * `MAX_TAG_NAME_LENGTH` is dropped rather than truncated (the `#pr` tag still applies).
 * Spec ambiguity resolved: §7.17 writes both `#repo/tags` and `#repo/{name}`; the brief rules
 * `#repo/{owner}/{repo}`, which this follows.
 */

/** `undefined` when `repo` cannot become a legal tag name (empty, or over the length cap). */
export function repoTagName(repo: string): string | undefined {
  const trimmed = repo.trim();
  if (trimmed === '') return undefined;
  const name = normaliseTagName(`repo/${trimmed}`);
  if (name === '' || name.length > MAX_TAG_NAME_LENGTH) return undefined;
  return name;
}

/**
 * The tags a recognised work object contributes (§7.17 "Auto-tags"): PR-like objects (GitHub
 * PR, GitLab MR, Bitbucket PR) get `#pr` plus the repo tag; tickets get their key. Everything
 * else — issues, runs, commits, compares, repo homes, Sentry issues, previews — contributes
 * nothing at Tier 0, because the spec's settings row names PRs and tickets only.
 */
export function autoTagNames(object: WorkObject): string[] {
  if (object.kind === 'ticket') {
    const key = object.ticketKey ?? object.key;
    return key ? [key] : [];
  }
  if (object.kind !== 'pr' && object.kind !== 'mr') return [];
  const tags = ['pr'];
  const repo = object.repo !== undefined ? repoTagName(object.repo) : undefined;
  if (repo !== undefined) tags.push(repo);
  return tags;
}

/**
 * The `defaultTagsFor` every stash entry point and the palette's defaults row share: the site
 * rule's static tags plus the computed auto-tags, or just the static tags when any gate is
 * closed (private site, rule's `autoTags` off, Developer switch or toggle off, no work object).
 * Reads the Developer settings per call, so a toggle takes effect on the next stash without a
 * worker restart. Never rejects: a settings read failure reads as the defaults (all on).
 */
export function createDefaultTagsFor(deps: {
  api: ChromeApi;
  sites: SiteLookup;
}): (url: string, title?: string) => Promise<readonly string[]> {
  return async (url, title) => {
    if (deps.sites.isPrivateUrl(url)) return [];
    const resolved = deps.sites.resolve(url);
    const base = resolved.fields.defaultTags;
    if (!resolved.fields.autoTags) return base;
    const { settings } = await readDeveloperSettings(deps.api);
    if (!settings.enabled || !settings.autoTags) return base;
    const object = recogniseWorkObject(url, title, {
      prefixes: settings.prefixes,
      providers: settings.providers,
    });
    if (!object) return base;
    return [...base, ...autoTagNames(object)];
  };
}
