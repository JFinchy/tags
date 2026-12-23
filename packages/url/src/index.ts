/**
 * `@tag-manager/url` — URL normalisation, rule matching and (§7.17, Tier 0) work-object
 * recognition. Dependency-free of app code, shared with No Twins.
 *
 * The Developer-integrations API M3-3 builds its surface on:
 *
 *  - `recogniseWorkObject(url, title?, options?)` → `WorkObject | undefined` — provider, kind,
 *    `key` (derived key, `gh:{owner}/{repo}#{n}` …), `displayKey` (chip label), `host`,
 *    `matchKey`, `repo`, `number`, `ticketKey`, `subPage`, `source`. `options.prefixes` is the
 *    ticket-prefix allowlist; `options.providers` the per-provider switches (§7.9).
 *  - `extractTicketKeys(text, prefixes)` → allowlisted `PREFIX-digits` keys in order;
 *    `normaliseTicketPrefix` / `learnPrefixFromKey` back the prefix store.
 *  - `workObjectMatchKey(url, options?)` → the "one PR = one page" identity
 *    (`work:https://host|key`, scheme and port kept) or `undefined`; `workObjectBaseUrl(url,
 *    options?)` reverses it to THE URL's own base page, `workObjectBaseUrls(url, options?)`
 *    to every base sharing the match key (GitHub's shared issue/PR number space yields both
 *    `/pull/N` and `/issues/N`) for lookups against records stored under strict keys;
 *    `normalizeUrlForMatch(url, strategy)` honours it when the strategy carries
 *    `workObjectKey` (the duplicates engine's toggle, injected so No Twins never bundles the
 *    recogniser).
 *  - Types: `WorkProvider`, `WorkKind`, `WorkObject`, `RecogniseOptions`, `UrlMatchStrategy`.
 *
 * Also pre-M3: `findDuplicateTab`, `matchesRulePattern`, `findRuleForUrl`, `extractDomain`.
 */
export * from './find-duplicate.js';
export * from './ticket-key.js';
export * from './url-matching.js';
export * from './work-objects.js';
