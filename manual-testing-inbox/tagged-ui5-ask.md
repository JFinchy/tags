# UI-5: Say what you want done (`tags-c06m`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/ask/`, `src/domain/request/match.ts`, `src/background/messages.request.ts`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **What to try: Say what you want done**.

## Checks
- [ ] Open a page twice. In the search box type `close duplicates`, then choose **Do this**. One of the two is listed. Press **Do it**, then **Undo**: both are open again.
- [ ] Type `>` and choose **Do something in your own words**. Try the five examples.
- [ ] Leave one tab out, press **Do it**: that tab is untouched.
- [ ] `tag the … tabs as …`, with a word from your own tabs: the tag is on those pages, and ⌘Z takes it off.
- [ ] `snooze … until tomorrow` with one tab, then **Undo**: it is back.
- [ ] With 11 tabs of one site open, type `close github.com tabs` (your site): it asks a second time.
- [ ] With AI connected: type something the rules do not know and press Enter. It shows a preview, or says it is not sure. It never does anything by itself.

## Pass criteria

Nothing changes before **Do it**, what was left out stays, and Undo brings closed tabs back.
