# UI-8: A project sorted by kind (`tags-ymcc`)

Branch: `feat/r2-project`
Files changed: `domain/about/kinds.ts`, `domain/workspaces/project-tags.ts`, `background/messages.project.ts`, `ui/next/workspaces/WorkspacesScreen.tsx`

## What to verify

Your own pages stand under the kind you would look for them. The kind is guessed from the address and title, so only real pages show whether the guesses are good.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Workspaces: A project, sorted by kind**.

## Steps
- [ ] Open **Workspaces**. In the **⋯** menu of a workspace with many pages, choose **Sort by kind of page**. Compare with the prototype.
- [ ] Look through the kinds. No page stands under a kind that is plainly wrong.
- [ ] Choose **Show as one list**, then **Undo**: it is sorted again.
- [ ] Look at the number keys above the tab list. The one tag of a sorted workspace is not there. Give it a number in **Tags**: it is.

## Pass criteria

Every page is there once, under a kind that makes sense, and nothing about the workspace itself changed.
