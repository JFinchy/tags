# UI-6: The new interface by default (`tags-wzf1`)

Branch: `feat/ui6-on`
Files changed: `domain/settings/ui-next.ts`, `ui/ui-switch.tsx`, `ui/SettingsView.tsx`, `background/messages.news.ts`, `wxt.config.ts`

## What to verify

Your own profile moves to the new interface with nothing lost, and the way back works. Automated tests cover a new install, an update and both ways back with sample data; only you can check it with yours.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Ways in: Dialog over a page**.

## Steps
- [ ] First, in the interface you use now: Settings, Export.
- [ ] With Tagged open in a tab, press the reload button on Tagged at `chrome://extensions`. Open it again: the new interface, with a line saying what moved. Press **OK**: it does not come back.
- [ ] `chrome://extensions/shortcuts`: the key you had is still there. If you had none, it is ⌥T. Press it on a website: the dialog opens.
- [ ] Count your tags, saved pages and snoozed tabs. They are the same as before.
- [ ] Settings, **Use the old interface**. Save a page there. Its Settings has **Use the new interface** at the bottom: press it. The page is under Saved, and saving it is in History.
- [ ] Open old bookmarks of Tagged, such as `tagged.html#shelf`: each opens its new place.
- [ ] Use it for two weeks. The old interface goes only after that (`tags-36s6`).

## Pass criteria

Nothing is missing after the update or after going back and forth, and the note is shown once.
