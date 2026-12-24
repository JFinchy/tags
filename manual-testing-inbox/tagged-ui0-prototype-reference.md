# Tagged UI-0: the prototype as the test reference

Branch: `feat/ui0-parity`
Files changed: `docs/reset/mockups/2026-12-ui-v2.html`, `tests/parity/`, `.github/workflows/ci.yml`

## What to verify

The shared tests treat the prototype with `?bare&release=1` as what release 1 must
look like. Only a person can say whether that is right: nothing wanted is hidden,
nothing that comes later still shows.

## Steps

1. In Chrome open `docs/reset/mockups/2026-12-ui-v2.html?release=1`.
2. Open the row menu (dots), type `>`, press space for peek, click All shortcuts,
   open Settings, AI, Snooze, Workspaces and Site.
3. Add `?bare&release=1` instead: only Tagged shows, without the side panel or the
   pretend browser.
4. After the branch's first CI run, open the `parity-pictures-1` and `-2` artifacts.

## Pass criteria

No release 2 or M4.5 feature shows anywhere, no release 1 feature is missing, and
the pictures show the screens named by each test.
