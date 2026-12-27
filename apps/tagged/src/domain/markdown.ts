import { stripCredentials } from './url-key';

export interface MarkdownLinkInput {
  title?: string;
  url: string;
}

function sanitizeTitle(raw: string): string {
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      cleaned += raw[i] as string;
    }
  }
  return cleaned.replace(/\s+/gu, ' ').trim();
}

function sanitizeUrl(raw: string): string {
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += raw[i] as string;
    }
  }
  return cleaned.trim();
}

/** An address as every copy action writes it: never with a name or password (`user:password@`). */
export const copiedUrl = (raw: string): string => stripCredentials(sanitizeUrl(raw));

function escapeLinkText(title: string): string {
  // `<`, `>` and backticks too: a title can carry an autolink, raw HTML or a code span.
  return title.replace(/[\\[\]<>`]/g, '\\$&');
}

function formatDestination(url: string): string {
  const safe = url.replaceAll('\\', '%5C');
  if (/[\s()<>]/u.test(safe)) {
    return `<${safe.replaceAll('<', '%3C').replaceAll('>', '%3E')}>`;
  }
  return safe;
}

/** Formats one link as CommonMark `[Title](url)`. Returns `''` when the URL is empty. */
export function formatMarkdownLink(item: MarkdownLinkInput): string {
  const cleanUrl = copiedUrl(item.url);
  if (!cleanUrl) return '';
  // A page without a title is often named by its address.
  const title = item.title ?? '';
  const cleanTitle = sanitizeTitle(title.trim() === item.url.trim() ? cleanUrl : title);
  const label = escapeLinkText(cleanTitle || cleanUrl);
  return `[${label}](${formatDestination(cleanUrl)})`;
}

/** Formats 0 links as `''`, 1 link as `[Title](url)`, and multiple links as `- [Title](url)` lines. */
export function formatMarkdownLinks(items: readonly MarkdownLinkInput[]): string {
  const formatted = items.map(formatMarkdownLink).filter((line) => line.length > 0);
  if (formatted.length === 0) return '';
  if (formatted.length === 1) return formatted[0] as string;
  return formatted.map((line) => `- ${line}`).join('\n');
}
