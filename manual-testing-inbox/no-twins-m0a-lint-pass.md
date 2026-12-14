# No Twins 0.2.0 after the M0a lint and format pass

Branch: `feat/tagged-m0a`
Files changed: `apps/no-twins/**` and `packages/core/src/**` (Biome 2 formatting
and safe fixes, `type="button"` on buttons, `useCallback` in `theme-toggle.tsx`),
`packages/ui/src/components/ui/theme-selector.tsx` (storage detection rewritten).

## What to verify

The e2e suite (13 tests) covers duplicate resolution, but not the popup,
options page or theme picker, which this pass touched. Biome reordered imports
and rewrote some code automatically, so the UI needs one human pass.

## Steps

1. `pnpm --filter=@tag-manager/no-twins build`
2. In Chrome, open `chrome://extensions`, turn on Developer mode, then
   **Load unpacked** and pick `apps/no-twins/.output/chrome-mv3`.
3. Open `https://example.com/` in two tabs. The second should close and focus
   should jump to the first.
4. Click the No Twins toolbar icon. The popup lists recent activity; click
   **Rescan** (circular arrow) and the list refreshes.
5. Open the theme picker (swatch icon) in the popup, pick **light**, close and
   reopen the popup: the theme sticks.
6. Open the options page (popup › settings). Add a per-site rule, then remove
   it with its delete button. Nothing submits or reloads the page.

## Pass criteria

Each step behaves as described, with no errors in the service worker console
(`chrome://extensions` › No Twins › "service worker").
