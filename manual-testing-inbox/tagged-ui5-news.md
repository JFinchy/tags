# UI-5: One line for news (`tags-c1qp`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/background/messages.news.ts`, `src/ui/next/news/NewsLine.tsx`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: One quiet line for news**, and **When something happens** (After a crash, A pull request was merged, A habit it noticed, You renamed a tab group, Tabs that belong to a workspace).

## Checks
- [ ] Rename a tab group that is linked to a workspace, then open the dialog: one line asks to rename the workspace too. **Rename it** works right there.
- [ ] Rename it again and press **Not now**. Close and open the dialog: the line stays away.
- [ ] Drag two tabs into a workspace’s group. In the full page the line offers its tag; **Undo** takes it off both.
- [ ] With GitHub connected and a merged pull request open in a tab you are not using: **Save and close it** closes it.
- [ ] In the dialog, a line whose button closes or opens tabs leads to the full page, where the same line is.
- [ ] Turn Chrome’s notifications for snoozed tabs off, let one come back: the line says “1 tab is back from snooze.”
- [ ] Type in the search box: the line is gone while you search.

## Pass criteria

Never two lines, never a pop-up, and **Not now** is remembered.
