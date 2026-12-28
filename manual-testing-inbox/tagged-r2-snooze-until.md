# Snooze until something happens

Branch: `feat/r2-later`
Files changed: see `git log --grep tags-bqyu`

## What to verify

A page closed until a pull request is merged, a workspace is switched to or a website is opened
again really comes back, in real Chrome, with the real GitHub and across a restart. The tests use
stand-ins for all three.

Have the prototype open beside it: `docs/reset/mockups/2026-12-ui-v2.html`, App map.

## Steps

1. Open two pages of one site and have a second workspace. On one page press `⌥Z`. Compare with App map "Tabs: Snooze until something happens".
2. Choose "I switch to <workspace>". Look in the Snoozed filter: the line says "Until you switch to …".
3. Switch to another workspace. Nothing comes back. Switch to the one you chose: the page is back in that window.
4. Snooze one page of a site with "I open <site> again". Click around in a tab of that site that was already open: nothing. Open the site in a new tab: the page is back beside it.
5. Snooze a page the same way, quit Chrome and start it with "Continue where you left off". The restored tabs do not bring it back; a new tab after about 20 seconds does.
6. With GitHub connected and an open pull request in a tab, snooze another page until it is merged. Merge or close it on GitHub and wait up to 30 minutes. Compare the line above the list with App map "When something happens: Something you waited for".
7. Start presenting (`⌥K`), then switch to a workspace a page waits for. Nothing opens until you stop.
8. Turn on the old interface (Settings) and open Snoozed: it lists such a page with what it waits for, and "Wake now" opens it.

## Pass criteria

Each page comes back once, where the step says, and never while presenting. The News line names
what happened and the page. Nothing is only in Snoozed after it is back.
