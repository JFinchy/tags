# UI-7: Pick up where you left off (`tags-qza8`)

Branch: `feat/r2-resume`
Files changed: `domain/workspaces/left.ts`, `domain/workspaces/switch.ts`, `background/messages.pickup.ts`, `ui/next/pickup/`

## What to verify

Coming back to a workspace puts you on the page you left, in real Chrome with your own tabs, and the question on leaving never gets in the way.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Workspaces: Leave yourself a note**, then **Workspaces: Welcome back, with your note**.

## Steps
- [ ] In the full page, open **Workspaces** and switch to a workspace with at least three pages. Go to its second page.
- [ ] Open Tagged there (`⌥T`) and switch to another workspace with `@`. The switch happens at once.
- [ ] Open Tagged again. It asks what you were in the middle of. Compare with the first prototype screen. Type a line and press Enter: it says that it is saved.
- [ ] Switch back. Your second page is in front. Open Tagged: the welcome shows your note. Compare with the second prototype screen.
- [ ] Press **Done with this note**, then `⌘Z`: the note is back on the workspace (switch away and back to see it).
- [ ] Switch away, and press Esc in the question: only the question goes. Switch back: you are on the page you left.
- [ ] Press `⌥K` to present after leaving a workspace: neither line shows.

## Pass criteria

You always land on the page you left, and you never have to answer anything to go on.
