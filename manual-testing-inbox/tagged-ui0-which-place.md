# Tagged UI-0: which place may do what

Branch: `feat/ui0-which-place`
Files changed: `apps/tagged/src/background/access.ts`, `apps/tagged/src/background/full-spots.ts`, `apps/tagged/src/background/messages.ts`, `apps/tagged/src/ui/change-guard.ts`, `apps/tagged/src/ui/FullTabShell.tsx`

## What to verify

Every worker message is checked against one central table (`ACCESS`) for the place it came from
(in-page dialog, toolbar popup, or full page), with `ui.next` off and on. Prototype reference: the
dialog vs full-page views in `docs/reset/mockups/2026-12-ui-v2.html` (stored data, test users,
GitHub token, AI keys, import/export/reset, and private sites stay out of the in-page dialog).

## Steps

1. Open the palette dialog on a regular website (`Alt+K` / configured shortcut) and tag the page,
   then switch to another tab/window while trying to trigger an action.
2. In the full page (`tagged.html`), open Settings → Sites and add a private site rule (e.g.
   `bank.example`).
3. With `ui.next` on (via developer console in the extension page), verify `sites.list` from the
   dialog does not include `bank.example`, and attempting to edit/delete it or create a private
   rule from the dialog is refused.
4. Trigger a full-page spot link (e.g. `#settings?spot=github` or `full.open({ spot: 'github' })`)
   and verify the full page opens on Settings with `data-spot="github"`.
5. Verify a website cannot open `popover.html` directly and send messages (no minted capability).

## Pass criteria

- Step 1: actions work when the dialog is focused and uncovered; refused when inactive/unfocused.
- Step 3: private site rules are hidden and cannot be edited or deleted from the dialog.
- Step 4: full page opens to the exact named route with `data-spot` set.
- Step 5: direct `popover.html` calls are rejected.
