import {
  type RecogniseOptions,
  recogniseWorkObject,
  type WorkKind,
  type WorkObject,
  type WorkProvider,
} from '@tag-manager/url';
import type { LiveChip } from '../github/view';

/** What a palette row shows instead of a long title (§7.17 "Work-object chips"). */
export interface WorkChip {
  provider: WorkProvider;
  kind: WorkKind;
  /** `PR #482 · tags`, `ENG-142`. */
  label: string;
  /** The tab title without the provider's boilerplate. */
  title?: string;
  /** `files`, `commits`: the sub-page of the same object. */
  sub?: string;
  /** From the connected GitHub account (Tier 1). */
  live?: LiveChip;
}

const SUFFIXES: Partial<Record<WorkProvider, RegExp[]>> = {
  gitlab: [/\s\([!#]\d+\)\s·\s.*$/],
  bitbucket: [/\s[—–-]\sBitbucket$/],
  jira: [/\s[—–-]\s(?:[\w .]*\s)?Jira$/],
  linear: [/\s[|—–-]\sLinear$/],
};

/** GitHub: `{title} by {author} · Pull Request #482 · owner/repo`. */
function githubTitle(title: string): string {
  const cut = title.replace(/\s·\s(?:Pull Request|Issue)\s#\d+\s·\s.*$/, '');
  return cut === title ? title : cut.replace(/\sby\s[\w-]+(?:\[bot\])?$/, '');
}

/** The tab title without the number, repo, key and site name the chip already says. */
export function tidyTitle(object: WorkObject, title: string): string {
  let out = title.trim();
  if (object.provider === 'github') out = githubTitle(out);
  for (const suffix of SUFFIXES[object.provider] ?? []) out = out.replace(suffix, '');
  const key = object.ticketKey;
  if (key) out = out.replace(new RegExp(`^\\[?${key}\\]?(?![\\w-])[\\s:·—–-]*`, 'i'), '');
  return out.trim();
}

export function chipOf(
  url: string,
  title: string,
  options: RecogniseOptions
): WorkChip | undefined {
  const object = recogniseWorkObject(url, title, options);
  if (!object) return undefined;
  const tidy = title === url ? '' : tidyTitle(object, title);
  return {
    provider: object.provider,
    kind: object.kind,
    label: object.displayKey,
    ...(tidy && tidy !== object.displayKey ? { title: tidy } : {}),
    ...(object.subPage ? { sub: object.subPage.split('/')[0] as string } : {}),
  };
}
