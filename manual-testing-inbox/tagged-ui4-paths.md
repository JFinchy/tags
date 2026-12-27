# UI-4: Paths, addresses and compare (`tags-6v8o`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/site/**`, `apps/tagged/src/background/messages.paths.ts`

Turn the new interface on (`ui.next`) first. Have something running on localhost.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Site: Paths and link options**, **Site: Compare two addresses**, **What to try: Site: paths**.

## Checks
- [ ] In **Site**, **Paths**, paste a whole link from your app into **Add path**: its options are taken along, and the line under the form shows the right link.
- [ ] Add another address and choose it: every link in the list changes to it.
- [ ] Your addresses from the old Developer settings are listed for the site that is one of them.
- [ ] **Compare side by side**: both pages are visible. In Chrome 155 or newer, in one window.
- [ ] Give a path a test user and open it from the full page: you are signed in as that user after the page loads the second time.
- [ ] Open the same path from the dialog: the page opens and Tagged says why the test user was not used.
- [ ] **Copy** works in the dialog on a normal website.

## Pass criteria

A saved path opens the right page on the right address, as the right user.
