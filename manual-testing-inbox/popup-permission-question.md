# Settings that ask Chrome for access, from the toolbar popup

Branch: `feat/ui-wave1-b`
Files changed: none yet. This decides whether a fix is needed in `apps/tagged/src/ui/next/settings/page/{AiScreen,CalmPart,FindScreen,GitHubScreen}.tsx`

## What to verify

These switches save only after Chrome's "Allow?" question is answered. If the question closes the
popup, the answer is given but the setting is never saved. Tests cannot show Chrome's question.
Compare with the screens "Finding things", "Low power", "Set up AI" and "GitHub" in
`docs/reset/mockups/2026-12-ui-v2.html`.

## Steps

Use a test profile, not your everyday one.

1. Build this branch (`pnpm turbo run build --filter=@tag-manager/tagged`) and load it at `chrome://extensions`.
2. Click the Tagged icon in the toolbar, turn on the new interface, and open Settings.
3. In the low power settings, turn on "Lighten open pages in low power" and press Allow.
4. Note whether the popup stayed open. Open Settings again and look at the switch.
5. Take the access away: `chrome://extensions`, Tagged, Details, Site access. Then do the same with
   reading every page you save (Finding things), Connect in "Set up AI", and Connect in GitHub.

## Pass criteria

After Allow, each setting is on when you open Settings again, whether or not the popup closed.
If one is off, write down which, and whether the popup had closed.
