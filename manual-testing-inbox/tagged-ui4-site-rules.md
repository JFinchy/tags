# UI-4: Site rules and pages (`tags-sq37`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/site/**`, `sites.clearData` in `apps/tagged/src/background/messages.calm.ts`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Site: Rules**, **Site: Pages**, **What to try: Rules for this site**.

## Checks
- [ ] Open the dialog over a website and press **Site**: it opens on that website.
- [ ] Type a tag, then press straight on another list: both are kept.
- [ ] Set **Open new pages** to a tab group, name it, and open a new tab of that site: it joins the group.
- [ ] Every rule from the old **Sites** page is under **All your rules** and says the same.
- [ ] In the full page, make a test site **Private**: its pages leave the lists. Turn it off: saved ones are back.
- [ ] In the dialog, private sites are not named anywhere on the screen.
- [ ] On a site you are signed in to, **Clear this site’s data**: Chrome asks, you stay signed in (or the site itself signs you out because it kept its sign-in outside cookies).
- [ ] Dark and light, beside the prototype.

## Pass criteria

Every rule can be set, found again and deleted, and does what its sentence says.
