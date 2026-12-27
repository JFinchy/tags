# Closing a page that asks "Leave site?", after a reload (`tags-hp4i`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/domain/stash/remove.ts`, `apps/tagged/entrypoints/background.ts`

## What to verify

A page with unsaved work must never be closed behind your back. Tests use a made-up browser; Chrome's own question can only be tried by a person.

## Steps

1. Open a page that asks before it closes, such as a half-written comment on GitHub, and type something.
2. Save and close that tab with Tagged. Chrome asks "Leave site?". Press **Cancel**.
3. Open `chrome://extensions` and press the reload arrow on Tagged.
4. Save and close the same tab again.
5. Quit Chrome fully, start it, and save and close an ordinary tab.

## Pass criteria

In step 4 the tab stays open with your text, and Tagged says the page is asking. In step 5 the tab closes normally.
