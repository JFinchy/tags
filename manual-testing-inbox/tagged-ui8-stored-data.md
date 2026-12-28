# UI-8: Stored data (`tags-4mpm`, `tags-92i9`)

Branch: `feat/r2-stored`
Files changed: `domain/stored/`, `background/messages.stored.ts`, `ui/next/site/page/Stored.tsx`, `StoredForm.tsx`, `ui/next/site/SiteScreen.tsx`

## What to verify

Site has a tab that lists, changes and clears what one website has stored. Chrome's own permission prompts cannot be answered by automated tests, and only you can tell whether a site you are signed in to stays signed in.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome.

## Steps
- [ ] (**Site: Stored data**) Open a site you are building, for example `http://localhost:3000`, then Tagged in the full page → **Site** → **Stored data**. Press **Allow access**: Chrome names that one site only. The list appears.
- [ ] (**Site: Stored data**) All values are hidden. Press **Show** on one, switch to another tab and come back: it is hidden again.
- [ ] (**Site: Stored data**) Compare with DevTools → Application: the same keys and cookies. Cookies marked there as HttpOnly are marked here.
- [ ] (**Site: Stored data**) Turn a `true` off, edit a value, add an item, delete a cookie. Look in DevTools after each, then press **Undo**: it is as before, and a cookie has its old settings.
- [ ] (**Site: Stored data**) Start editing, close the page of the site, press **Save changes**: it says so, and your text is still there.
- [ ] (**Site: Stored data**) Press **Clear all** → **Clear it** on a site you are signed in to with a cookie. Chrome asks once. The list has cookies only, and you are still signed in.
- [ ] (**Site: Stored data**) Press **Save as a test user**: the form for a new test user opens, filled in.
- [ ] (**What to try: Private values stay off websites**) Open Tagged over the website and in the toolbar popup: **Stored data** only offers the full page.
- [ ] (**History**) Make a change, quit Chrome, open it again: History says **This can no longer be undone.** and names no key or value.
- [ ] In `chrome://extensions` take the site access away while the list is open: the values go and it asks again.

## Pass criteria

Each change is in DevTools at once, Undo takes exactly that back, cookies survive **Clear all**, and no value shows anywhere but in this tab.
