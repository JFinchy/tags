# Manual testing inbox

A coordination point for merging into `main` without losing track of what
still needs a human to click through. "Compiles and tests pass" isn't the same
as "a human confirmed this works", especially for an extension, where Chrome
itself is part of the system under test.

## The convention

- A branch that's implementation-complete (compiles, unit and e2e tests pass)
  but hasn't been manually exercised adds one file here:
  `<feature-slug>.md`, named for the feature, not the branch.
- That file is committed with the branch's normal diff, so it merges into
  `main` with the code it tests.
- The file states, at the top, which branch it came from, so a tester (or the
  next agent) knows where to route a fix.
- The same commit adds one line for the feature to `PRIORITIES.md`, in the
  tier that matches its impact if it turned out to be broken.
- Work through `PRIORITIES.md` top-down, Critical first, against the merged
  build on `main`, not against individual branches.
- **Pass:** move its line to **Backlog** at the bottom of `PRIORITIES.md`
  (dated). Leave the detail file in place as the record of what was verified
  and how. The feature record itself lives in
  `docs/reset/2026-12-reset-proposal.md` until a `FEATURES.md` exists.
- **Fail:** leave the line in its tier with a one-line note on what broke,
  pointing at the detail file. Fix it on the originating branch, re-merge,
  re-test.

## Tiers

- **Critical:** blocks the project: data safety (bookmark before close, Shelf
  undo, export/import), the core data layer, CI, permissions and security.
- **Important:** a core product flow (palette, stash, find, dev env switching).
- **Minor:** cosmetic, an edge case, polish.
- **Backlog:** passed. A dated log, newest first.

## Detail file format

```markdown
# <Feature name>

Branch: `<branch-name>`
Files changed: <short list, or "see `git log` on the branch">

## What to verify

<1-2 sentences on what this does and why it needs a human.>

## Steps

1. ...

## Pass criteria

<what "it worked" looks like, concretely>
```

Keep steps concrete and copy-pasteable (exact commands, exact UI labels).
