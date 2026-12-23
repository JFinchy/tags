# Tagged M3-2 Developer integrations Tier 0: auto-tags, one-PR-one-page, Developer settings

Branch: `feat/tagged-m3-2` (worktree `tags-m3-2`)
Files changed: see `git log 8b5899e..feat/tagged-m3-2`; main areas `packages/url/src/{work-objects,ticket-key,url-matching}.ts`, `apps/tagged/src/domain/{sites,shelf,duplicates,settings,groups,performance}/`, `apps/tagged/src/domain/url-key.ts`, `apps/tagged/src/background/{messages,open}.ts`, `apps/tagged/src/ui/tag-editor.tsx`

## What to verify

Stashing a work URL pre-fills the §7.17 auto-tags (`#pr`, `#repo/{owner}/{repo}`, ticket key), the built-in `*.*` Sites rule pack is visible/editable but never deletable, and the Developer settings keys (master switch, sub-pages-as-one, per-provider switches) gate all of it plus the one-PR-one-page collapse. The automated tests cover this against a fake browser; only a human can check the real stash dialog chips, the real Sites list, and that storage-level toggles take effect without a worker restart. **Note:** the Developer settings section has no UI yet (that is M3-3) — steps 5-8 set the keys from the service-worker console.

## Steps

1. Load the production build (`pnpm --filter @tag-manager/tagged build`, load `apps/tagged/.output/chrome-mv3`) in a fresh-ish profile.
2. **Auto-tags on a GitHub PR**: open any `https://github.com/{owner}/{repo}/pull/{n}` page, run the palette command `Stash current tab`. The Add tags editor pre-fills removable chips `#pr` and `#repo/{owner}/{repo}` (e.g. `#repo/ledger/ledger`); finish the stash and find the page again: it carries both tags.
3. **Ticket key**: open a provider ticket URL such as `https://{your-team}.atlassian.net/browse/ENG-142` (recognition is URL-only, the page need not load) and stash it: the editor pre-fills `#ENG-142`. A GitHub **issue** URL (`…/issues/{n}`) deliberately contributes nothing at Tier 0 — the spec's settings row names PRs and tickets only — so it shows no auto-tag chips.
4. **Built-in pack**: open the Tagged tab → **Sites**. A `*.*` row is listed first (no name, no description — it sorts ahead of every rule you have made). Click **Edit**, give it a description (or a name), Save: the row keeps your edit after a reload, and the next GitHub PR stash still pre-fills `#pr` (the pack still carries auto-tags). Now click **Delete** on that row: after the list reloads the `*.*` row is **still there** — the pack is never deletable (the toast may claim it was removed; the list is the source of truth).
5. **Developer settings without a UI** (service worker console: `chrome://extensions` → Tagged → service worker). Read the current section:
   ```js
   chrome.storage.sync.get('tagged.settings').then((v) => console.log(v['tagged.settings']?.developer));
   ```
   Patch it (other settings sections are left alone):
   ```js
   const patchDev = async (p) => { const K = 'tagged.settings'; const r = (await chrome.storage.sync.get(K))[K] ?? {}; await chrome.storage.sync.set({ [K]: { ...r, developer: { ...(r.developer ?? {}), ...p } } }); console.log(((await chrome.storage.sync.get(K))[K]).developer); };
   ```
6. **Master switch off → no auto-tags**: `await patchDev({ enabled: false })` — stash a **different** GitHub PR: no `#pr`/`#repo` chips at all. `await patchDev({ enabled: true })` and stash again: the chips are back. (The master switch also disables the sub-page collapse while it is off — §7.9 gates everything.)
7. **Sub-pages-as-one off → duplicates stop collapsing**: `await patchDev({ subPagesAsOne: false })` — open both `https://github.com/{owner}/{repo}/pull/{n}` and the same URL + `/files` in two tabs (leave Duplicates on its default flag): palette search `is:dup` does **not** flag them as one page. `await patchDev({ subPagesAsOne: true })` and repeat: the pair is now flagged as duplicates (or jumped to, if you switched Duplicates to jump). Restore: `await patchDev({ subPagesAsOne: true })`.
8. **Provider switch off → that provider unrecognised**: `await patchDev({ providers: { github: false } })` — stash a GitHub PR: no auto-tags; open the PR base + `/files` pair: not duplicates (other providers are unaffected — a GitLab MR pair still collapses). Restore everything with `await patchDev({ enabled: true, autoTags: true, subPagesAsOne: true, prefixes: [], providers: {} })` (an absent provider key reads as on).

## Pass criteria

Every step behaves as described with the defaults (all toggles on): PR/ticket stashes arrive tagged, the `*.*` pack survives edits but never disappears, each Developer key gates exactly what it claims the moment it is written (no worker restart), and the final restore leaves a first-run-shaped settings section. Nothing is closed, deleted or re-tagged beyond what the steps ask for.
