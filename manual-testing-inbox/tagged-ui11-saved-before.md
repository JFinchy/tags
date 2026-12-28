# UI-11: You saved this before (`tags-cxzb`)

Branch: `feat/r2-memory`
Files changed: `domain/been/`, `background/messages.been.ts`, `background/shortcut-result.ts`, `ui/next/been/`

## What to verify

The dot shows on the toolbar button at the right moment, and does not nag. A test cannot see the toolbar.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: You have been here before**.

## Steps
- [ ] Pin the Tagged button. Go to a page you saved some days ago: it gets an orange dot. In another tab the dot is not there.
- [ ] Open Tagged: the line says how long ago, and your note if it has one.
- [ ] Press **Show related pages**: Peek opens on this page.
- [ ] Press **Hide**: the line and the dot are gone.
- [ ] Go to the same page with `?utm_source=test` at the end: the dot is there.
- [ ] On a page with the dot, use a shortcut that acts by itself: ✓ or ! shows, and the dot comes back.
- [ ] Quit and reopen Chrome with your tabs: they do not all get dots.
- [ ] Go to a saved page of a site you marked private: no dot.

## Pass criteria

You notice it when it helps, and never on a page that was open all along.
