import type { RecogniseOptions, WorkObject } from '@tag-manager/url';
import type { Tab } from '../../platform/chrome-api';
import { objectOf, urlOf } from './tabs';

export interface ReviewPlan {
  /** The open pull request tab the plan came from. */
  prTab: Tab;
  /** `PR #482 · tags`. */
  label: string;
  /** The pull request's Files page. */
  filesUrl: string;
  /** The localhost or preview tab to put it beside, when one is open. */
  page?: Tab;
  /** Preview pages are open but none is clearly this pull request's: ask, do not guess. */
  unsure?: boolean;
  /** The head commit's deployment, to open when no tab holds it. */
  previewUrl?: string;
}

const FILES: Partial<Record<WorkObject['provider'], string>> = {
  github: 'files',
  gitlab: 'diffs',
  bitbucket: 'diff',
};

const LOOPBACK = /^(localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * Whether a preview is clearly this pull request's: a Netlify site named like the repo, or a
 * host that starts with the repo's name, or a title that names the pull request.
 */
function isTiedPreview(tab: Tab, pr: WorkObject, options: RecogniseOptions): boolean {
  const object = objectOf(tab, options);
  if (object?.kind !== 'preview') return false;
  if (object.previewOfPr !== undefined && object.previewOfPr !== pr.number) return false;
  const repo = (pr.repo?.split('/').pop() ?? '').toLowerCase();
  if (object.provider === 'netlify') {
    return object.key.toLowerCase() === `netlify:${repo}#${pr.number}`;
  }
  const host = new URL(urlOf(tab)).hostname;
  const named = new RegExp(`(?<![\\w.-])${repo.replace(/[.]/g, '\\.')}#${pr.number}(?!\\d)`, 'i');
  return host.startsWith(`${repo}-`) || named.test(tab.title ?? '');
}

const isPreview = (tab: Tab, options: RecogniseOptions) =>
  objectOf(tab, options)?.kind === 'preview';

const isLoopback = (tab: Tab) => LOOPBACK.test(new URL(urlOf(tab)).hostname);

/**
 * `>review PR` (§7.17). `tabs` are usable ones, the current tab first. The page beside it is this
 * pull request's preview, else a dev server, else the preview the person is looking at.
 */
export function planReview(
  tabs: readonly Tab[],
  options: RecogniseOptions,
  /** The connected account's preview deployment for a pull request's tab. */
  previewFor?: (url: string) => string | undefined
): ReviewPlan | undefined {
  for (const prTab of tabs) {
    const pr = objectOf(prTab, options);
    const files = pr && FILES[pr.provider];
    if (!pr?.baseUrl || !files || (pr.kind !== 'pr' && pr.kind !== 'mr')) continue;
    const others = tabs.filter((t) => t.id !== prTab.id);
    const current = others.find((t) => t.id === tabs[0]?.id);
    const link = previewFor?.(urlOf(prTab));
    // GitHub names this pull request's deployment, so a tab on it beats any guess.
    const page = link
      ? (others.find((t) => new URL(urlOf(t)).origin === new URL(link).origin) ??
        others.find(isLoopback))
      : (others.find((t) => isTiedPreview(t, pr, options)) ??
        others.find(isLoopback) ??
        (current && isPreview(current, options) ? current : undefined));
    return {
      prTab,
      label: pr.displayKey,
      filesUrl: `${pr.baseUrl}/${files}`,
      ...(page ? { page } : {}),
      ...(!page && link ? { previewUrl: link } : {}),
      ...(!page && !link && others.some((t) => isPreview(t, options)) ? { unsure: true } : {}),
    };
  }
  return undefined;
}
