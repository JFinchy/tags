# Tagged M4-2 Meaning search

Branch: `feat/tagged-m4-2`
Files changed: see `git log 8200f66..feat/tagged-m4-2`

## What to verify

On-device search by meaning. Automated tests use a fake model (and `pnpm check:model` in
`apps/tagged` checks the real one on six titles), so a person needs to judge result quality on a
real archive, the permission prompt, and low power behaviour. It also fixes a bug that made Chrome
reject every offscreen-page message, including the M2b battery reports.

## Steps

1. `pnpm build` in `apps/tagged`; load `.output/chrome-mv3` unpacked. Confirm the install warnings
   are the same as before this change.
2. Tagged tab > Settings > Search: turn on "Meaning search". Watch the progress bar reach "Ready".
   Try Cancel once, and once with the network off (expect a failure message and Retry).
3. Stash a few real articles from the current tab. Search for each by what it is about, using none
   of its title words. Keyword results should appear at once; meaning results join below them
   without moving the highlighted row.
4. Turn on "Index the text of every stashed page": Chrome asks for all-sites access. Deny once
   (nothing changes), then allow. Stash a window. Remove the access in `chrome://extensions` and
   reopen Settings (it says access was removed).
5. Mark a site private: its pages disappear from meaning results.
6. "Remove model and index": the feature is off and search behaves as before.
7. Turn on Developer profile access (localhost) and "Index the text of every stashed page", then
   turn the latter off: Settings > Search warned beforehand, all-sites AND localhost access are
   gone, and the Developer card's toggle shows off (turn it on again to restore it). A headless
   probe of real Chromium showed this; confirm the real prompts. With all sites never granted,
   turning Meaning search off keeps localhost access.
8. After a stash, turn Meaning search off: "Delete captured text" is still offered and works.
9. Performance: set battery to "when unplugged", unplug a laptop, and check low power turns on.

## Pass criteria

Relevant pages are found by meaning, nothing moves under the cursor, no new install warning, no
network request other than the model download, and low power reacts to the battery.
