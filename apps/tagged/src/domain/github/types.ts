export type ItemState = 'open' | 'draft' | 'merged' | 'closed';
/** Never "passing": a fine-grained token may not see every check, so a success proves nothing. */
export type ChecksState = 'failing' | 'pending';

/** One cached pull request or issue (table `githubItems`, this device only). */
export interface GithubItem {
  /** `owner/repo#n`, lower-cased. */
  key: string;
  /** The page on github.com, built by Tagged (never taken from a reply). */
  url: string;
  repo: string;
  number: number;
  kind?: 'pr' | 'issue';
  /** Only for review-queue rows, which have no tab or saved page to take a title from. */
  title?: string;
  state?: ItemState;
  mergedAt?: number;
  closedAt?: number;
  checks?: ChecksState;
  /** The head commit's deployment, https only. */
  preview?: string;
  /** Ticket keys named by the branch, title or description. */
  tickets?: string[];
  /** Pages its description links to, https only: issues, decisions, designs. */
  links?: string[];
  /** Those of `links` it says it closes. */
  closes?: string[];
  /** Waiting on the person's review. */
  queue?: boolean;
  /** When a search last listed it for review. */
  queuedAt?: number;
  /** The last search was incomplete and did not list it: it may not be waiting any more. */
  queueUnsure?: boolean;
  unavailable?: 'no-access' | 'sso';
  movedTo?: string;
  /** The last attempt to read it failed. */
  failed?: boolean;
  fetchedAt: number;
}

/** A pull request or issue to look up. */
export interface ItemRef {
  key: string;
  url: string;
  repo: string;
  number: number;
}
