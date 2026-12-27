# UI-5: GitHub settings (`tags-gnre`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/settings/page/GitHubScreen.tsx`, `MergedScreen.tsx`

Turn the new interface on (`ui.next`) first.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Settings: GitHub**.

## Checks
- [ ] Connect with a real read-only key: the field is empty afterwards, and your name is shown.
- [ ] Paste a wrong key: the message says what to do.
- [ ] Remove access to api.github.com in chrome://extensions: **Reconnect** appears and works.
- [ ] With a merged pull request open, **See the tabs** lists it. A tab that is not ticked says why.
- [ ] Save and close one, then **Undo**.
- [ ] **Disconnect** removes the key.

## Pass criteria

The key is never shown again, and only ticked tabs close.
