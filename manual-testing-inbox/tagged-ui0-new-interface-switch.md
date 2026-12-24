# Tagged UI-0: a place for the new interface (`ui.next` switch)

Branch: `feat/ui0-place`
Files changed: see `git log` on the branch (`apps/tagged/src/ui/ui-switch.tsx`, `ui/next/`,
`wxt.config.ts`)

## What to verify

A real shortcut is needed to close the in-page dialog, and only the real toolbar popup shows how it
opens: the automated tests can do neither. There is no prototype screen to compare with: the new
interface is only a placeholder (heading "New interface" and one button).

## Steps

1. Build (`pnpm --filter @tag-manager/tagged build`), load `apps/tagged/.output/chrome-mv3`. Chrome
   must be 135 or newer.
2. With the switch off (the default), open the in-page dialog, the toolbar popup and the full page.
   Each is as before.
3. In `chrome://extensions`, open Tagged's "service worker" console and run
   `chrome.storage.local.set({'ui.next': true})`.
4. Tagged sets no shortcut of its own: give "Open the Tagged palette" one at
   `chrome://extensions/shortcuts`. Open the in-page dialog on an ordinary website with it, then press
   Esc. Open it again,
   click outside the box (it closes), open it again.
5. Open the toolbar popup, then the full page.
6. In the dialog, click "Use the old interface". Type at once.
7. Turn the switch on again. Open the toolbar popup and the full page anew (a page already open
   keeps its interface) and repeat step 6 in each.

## Pass criteria

- Switch on: all three places show the placeholder; Esc closes the dialog and the popup, and a click
  outside the box closes the dialog.
- "Use the old interface" shows the old one in the same place, typing lands in its search box (dialog
  and popup), and it stays after reopening.
