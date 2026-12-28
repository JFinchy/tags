# UI-7: Presenting, and the key for tagging (`tags-70ck`, `tags-ozo1`)

Branch: `feat/release-2`
Files changed: `background/presenting.ts`, `domain/visibility/filter.ts`, `domain/snooze/register.ts`, `ui/next/presenting/`, `ui/next/next.tsx`, `ui/next/tabs/TabsScreen.tsx`

## What to verify

Nothing private shows in Tagged while you present. Automated tests plant a word in sample data; only you know which of your own pages, tags and names must not show.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Your day: Presenting: choose what to show**, then **While you present**. The switch for putting hidden tabs away is not built yet.

## Steps
- [ ] In the dialog over a website press `⌥K`. Pick a workspace, look at how many pages it hides, press **Start presenting**. The red mark appears.
- [ ] Look through Tabs, Tags and Workspaces, search for a private page, and type `>` and `@`. Nothing you would mind shows.
- [ ] Open the full page and the toolbar popup, and type `t` and a space in the address bar: the same.
- [ ] Press `⌥H`: **Not shown while you present**. Press Enter: you go back, and it is still on.
- [ ] Close a shown tab in Tagged, then press `⌘Z`: it comes back.
- [ ] Snooze a page for a minute or so, start presenting, and wait. It opens only when you stop.
- [ ] Quit Chrome and open it again: still on. Press `⌥K`: everything is back.
- [ ] With Tagged open in two windows, start in one: the other hides things too.
- [ ] At `chrome://extensions/shortcuts` give **Tag current tab** a key and press it on a website: **Add tags** opens for that page. Then press it on a new tab: it says the page cannot be tagged.

## Pass criteria

No hidden page, tag, workspace or note shows anywhere in Tagged while the mark is on, and everything is back after.
