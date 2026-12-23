# Tagged M3-3 Developer integrations: chips, threads, >open, !pr, >copy, >review PR

Branch: `feat/tagged-m3-3` (worktree `tags-m3-3`)
Files changed: see `git log feat/tagged-m3-3`; main areas `apps/tagged/src/domain/work/`, `apps/tagged/src/background/messages.ts`, `apps/tagged/src/ui/DeveloperOptions.tsx`

## What to verify

Pull requests, issues and tickets are recognised from addresses and tab titles only. Automated tests use made-up titles and a fake browser, so real GitHub titles, split view and the clipboard need a person.

## Steps

1. `pnpm --filter @tag-manager/tagged build`, load `apps/tagged/.output/chrome-mv3`. No new install warning.
2. Open a GitHub PR, its Files tab, and an issue of the same repo. Open the palette: rows show `PR #N · repo` / `Issue #N · repo` with a GH mark and a short title (no "by author · Pull Request" boilerplate).
3. Type `is:pr `, `is:issue `, `repo:<name> ` and `key:#N ` and check what is listed.
4. Stash the issue and PR. Type `@#N`: the PR/issue and pages naming `repo#N` are listed. Type `>open #N`: a tab group `repo#N` opens. Run it again: it jumps, nothing opens twice. Pages already open elsewhere are not moved.
5. On a GitHub tab type `!pr N` for an open PR (it jumps) and for a closed tab (it opens).
6. On a PR tab, `>copy` and Enter, then paste into Slack or GitHub: `repo#N: title` linking to the PR.
7. With a localhost page and a PR open, `>review PR`: the Files tab appears beside the page (split view on Chrome 155+, else a second window). Try with the page inside a shared tab group: nothing is added to the group.
8. Settings > Developer: turn Developer features off (chips, `is:pr`, `@#N`, `>open`, `!pr` and `>copy` for chat go), turn it on; switch GitHub off and on; add and remove a prefix.
9. If you have a Jira or Linear account: open a ticket, check its prefix appears in Settings, then `@KEY-1` and `>open KEY-1`. Not needed otherwise.

## Pass criteria

Each step behaves as described, with no permission prompt and no network request from the extension.

## Review round 1 changes

- With a pull request and its issue already open, run `>open` for it: they join one group, Undo puts them back, a second run jumps and offers "Add them".
- Run `>review PR` twice: the second run only switches to the pages already open.
- Add an https profile under a name already taken and allow the prompt: the host is not left under Tagged's site access in `chrome://extensions`.
