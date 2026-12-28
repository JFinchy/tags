# UI-8: Steps for a push to production (`tags-bazv`)

Branch: `feat/r2-project`
Files changed: `domain/project/`, `background/messages.project.ts`, `background/messages.news.ts`, `ui/next/project/`, `ui/next/news/NewsLine.tsx`

## What to verify

A real routine can be followed from start to end, also when Chrome is restarted halfway. Moving real tabs between windows and a real restart are what the automated tests cannot do.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Workspaces: Steps, for a push to production** and **When something happens: A push is under way**.

## Steps
- [ ] In **Workspaces**, open **⋯** on a workspace with three pages or more, choose **Add steps, for a push or a routine**. Write three steps, move one up, press **Save steps**. Compare with the prototype's steps screen.
- [ ] Have one of the pages open in another window. Press **Start, and open … pages**. All pages are in one new window, the open one moved there, none is there twice.
- [ ] Press `⌥T` in that window. Compare the line above the list with the prototype's "A push is under way".
- [ ] Press **Done**, then **Undo**: the same step is next again.
- [ ] Close the page of the next step. Press **Open it**: it opens again in the same window.
- [ ] Try to start the steps of another workspace: Tagged says which one is still going.
- [ ] Quit Chrome completely and open it again. The ticks are as you left them, and **Open it** goes to the open page and opens no second one.
- [ ] Press **All steps**, tick the rest, press **Finish**. Start again: nothing is ticked, and it says when you last finished.

## Pass criteria

The place is never lost, no page is opened twice, and nowhere does Tagged say that a deploy worked.
