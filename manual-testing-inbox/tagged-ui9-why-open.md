# UI-9: Why is this open (`tags-te99`)

Branch: `feat/r2-memory`
Files changed: `domain/trail/`, `background/messages.trail.ts`, `ui/next/trail/`, `ui/next/tabs/TabsScreen.tsx`, `ui/next/tabs/PeekPanel.tsx`

## What to verify

The trail matches what you really did. Tests use made-up tabs; only real browsing shows which openers Chrome tells.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Tabs: Why is this open? (⌥Y)**.

## Steps
- [ ] On a website, `⌘`-click a link, and in the new tab `⌘`-click another. Open Tagged on the middle page and press `⌥Y`: the first page is above it, the last below it.
- [ ] Press **Open** on one: you go there and no second tab opens.
- [ ] Quit Chrome, open it again with the same tabs, press `⌥Y` again: the trail is still there.
- [ ] Press **Save and close the tab it led to**, then `⌘Z`: the tab is back.
- [ ] Press **Make a workspace of this trail** and name it: the workspace has those pages.
- [ ] Type an address by hand and press `⌥Y` there: it says that Chrome does not say which.
- [ ] Mark the first website private in Site, then look at the middle page: the private page is not named.
- [ ] Peek (space) on the middle page: it says what opened it, and **How you got here** leads to the screen.
- [ ] Press `Esc` in the screen: you are back in the list, and Tagged is still open.

## Pass criteria

Every page on the trail is one you came through, nothing private is named, and closing can be undone.
