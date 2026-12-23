import { type RecogniseOptions, recogniseWorkObject, type WorkObject } from '@tag-manager/url';
import { formatMarkdownLink } from '../markdown';
import { tidyTitle } from './chip';

function chatName(object: WorkObject): string | undefined {
  const { kind, number, repo, ticketKey } = object;
  if (kind === 'pr' || kind === 'issue' || kind === 'mr') {
    const short = repo?.split('/').pop();
    return short && number !== undefined
      ? `${short}${kind === 'mr' ? '!' : '#'}${number}`
      : undefined;
  }
  return ticketKey;
}

/**
 * "Copy for chat" (§7.17): `[tags#482: Fix stash journal](url)` for a pull request or issue,
 * `[ENG-142: Title](url)` for a ticket. `undefined` for any other page.
 */
export function chatLink(
  url: string,
  title: string,
  options: RecogniseOptions
): string | undefined {
  const object = recogniseWorkObject(url, title, options);
  const name = object && chatName(object);
  if (!object || !name) return undefined;
  const tidy = title === url ? '' : tidyTitle(object, title);
  return formatMarkdownLink({
    title: tidy && tidy !== name ? `${name}: ${tidy}` : name,
    url: object.baseUrl ?? url,
  });
}
