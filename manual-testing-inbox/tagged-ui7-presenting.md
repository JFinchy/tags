# UI-7: Presenting, and the key for tagging (`tags-70ck`, `tags-ozo1`)

Branch: `feat/release-2`
Files changed: `background/presenting.ts`, `domain/visibility/filter.ts`, `domain/snooze/register.ts`, `ui/next/presenting/`, `ui/next/next.tsx`, `domain/presenting/put-away.ts`, `ui/next/tabs/TabsScreen.tsx`

## What to verify

Nothing private shows in Tagged while you present. Automated tests plant a word in sample data; only you know which of your own pages, tags and names must not show.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Your day: Presenting: choose what to show**, then **While you present**.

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

### Putting tabs away (use a second Chrome profile the first time)
- [ ] Open two windows with tagged pages, a tab group, a pinned tab, a `chrome://settings` tab and a site you marked private. Write down the order. Press `⌥K`: the screen says how many go, and how many of them to a minimized window. Compare with the prototype.
- [ ] Start. The strip shows only what you chose, the pinned tab and the page you are on. A minimized window holds the settings page and the private site.
- [ ] Press `⌥K`: every tab is back in its window, place and group, with the group's name and color. The minimized window is gone.
- [ ] Start again, quit Chrome, open it: hidden tabs are still away. Stop: they are back.
- [ ] Start again, close one of the two windows, then stop: its hidden tabs come back in a new window.
- [ ] Start with a playing video in a hidden tab: it stays.
- [ ] If you have a tab group shared with somebody: hide all of it and start. It is in the minimized window, and the other person still has it. Stop: it is back and still shared.
- [ ] Look at `chrome://bookmarks`, and type a hidden page's name in Tagged's search and after `t` and a space, while presenting: nothing.

## Pass criteria

No hidden page, tag, workspace or note shows anywhere in Tagged while the mark is on, and everything is back after. No tab is lost or doubled.
