# UI-4: Test users (`tags-sr2t`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/site/page/**`, `apps/tagged/src/background/messages.users.ts`, `apps/tagged/src/domain/dev/{auto-user,read-now,where}.ts`

Turn the new interface on (`ui.next`) first. Have a site of your own running on localhost, with a sign-in. Chrome's own question about access cannot be tested by a script, so every step that asks needs you.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Site: Test users**, **What to try: Site: test users**.

## Checks
- [ ] Sign in on your site. In Tagged's full page: **Site**, **Test users**, **Save what is stored now as one**. Chrome asks for that address only. Save it as a test user.
- [ ] Sign out on the site, then **Use now**: the page loads again and you are signed in.
- [ ] Refuse Chrome's question once: Tagged says nothing was read, or that it cannot be used yet, and **Allow access** works afterwards.
- [ ] Tick **Apply by itself**, open the site in a new tab: signed in, and the page loads twice only the first time.
- [ ] The same in a private window: nothing happens.
- [ ] Edit a test user you made in the old interface, change only its name, save, and use it: it still works.
- [ ] Make a test user in the toolbar popup: Chrome's question closes the popup, and the test user is saved.
- [ ] In the dialog over a website, **Test users** shows only a button to the full page.

## Pass criteria

You can switch who you are on your own site in a click, and no value is ever shown over a website.
