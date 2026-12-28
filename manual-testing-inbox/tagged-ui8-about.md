# UI-8: Everything about this page (`tags-7e00`)

Branch: `feat/r2-project`
Files changed: `domain/about/`, `background/messages.about.ts`, `domain/github/query.ts`, `ui/next/about/`

## What to verify

The right pages are found for a real pull request, and the reasons are true. Automated tests use a made-up GitHub; only your own shows whether it finds what you would expect.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Tabs: Everything about this page (⌥J)**.

## Steps
- [ ] With GitHub connected, open a pull request whose description says `Fixes #…` and links to a page. Wait until its state shows in Tagged. Press `⌥T`, then `⌥J`. Compare with the prototype: the issue, the linked page and the preview site are there and ticked.
- [ ] Look at the unticked ones. Each is at least a fair guess, and none is the page itself.
- [ ] Untick one, press **Just open**. Only the ticked pages that were not open are opened. Press **Undo**: those close again.
- [ ] Press `⌥J` again, change the name, press **Make a workspace**. Workspaces opens at the new one, with those pages. Press **Undo**: the workspace and its tag are gone.
- [ ] Highlight another row in Tabs and press `⌥J`: it is about that row.
- [ ] In Settings, GitHub, disconnect. Press `⌥J` on the same pull request: it lists only your own pages, and offers to connect GitHub.
- [ ] Press `⌥J` on a page of a private site: it says that it cannot look there.

## Pass criteria

Every reason is true, only strong ones start ticked, and nothing is opened, tagged or made until a button is pressed.
