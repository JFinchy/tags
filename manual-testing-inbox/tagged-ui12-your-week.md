# UI-12: Your week, and key tips (`tags-olsw`)

Branch: `feat/r2-memory`
Files changed: `domain/week/`, `background/messages.week.ts`, `background/messages.news.ts`, `ui/next/week/`

## What to verify

The numbers match what you did, and neither part nags. Only real use over a Monday shows that.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: Your week** and **What to try: Learn keys as you go**.

## Steps
- [ ] Type `>your week` and press Enter: the counts look right, and **found again** is the number in Settings, Search for this week.
- [ ] On a Monday open Tagged: one line about last week. Press **Not now**: it does not come back that day.
- [ ] In the screen, delete a tag with no pages, then `⌘Z`: it is back. Press **Keep** on it: it is not listed again.
- [ ] Press **Remove** on a page you never opened, then undo it: it is back in To read.
- [ ] Turn off **Show this on Mondays**: no line the next Monday.
- [ ] Select a page and click **Save and close** with the mouse, three times in all: the third message ends with **Next time, press ⌥S**. A fourth does not.
- [ ] Press `?`, turn off **Tell me the key of a button I click often**, click another button with a key three times: nothing is said about it.

## Pass criteria

The numbers are ones you believe, and each part can be turned off.
