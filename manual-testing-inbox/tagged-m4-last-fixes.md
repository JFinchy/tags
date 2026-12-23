# Tagged M4: last fixes before merge

Branch: `feat/tagged-m4`
Files changed: see `git log bce6f93..` on the branch.

## What to verify

How the command box reads "only close X" with a real model, and that "Suspend these" respects a
site rule added after its tabs were flagged.

## Steps

1. With local AI on, type `only close youtube.com` in the command box, then `just close youtube.com`
   and `close only youtube.com`. Then type `close everything except youtube.com`.
2. Settings > Performance & low power: set the tab budget low enough that tabs are flagged. Add a
   Sites rule with Memory "Keep loaded" for one flagged tab's site, then press "Suspend these" in
   the Performance view.
3. Turn on low power with page lightening and all-sites access, leave a tab with a muted looping
   video in the background for 5 minutes, then switch to it.

## Pass criteria

1. The first three never offer to close everything except something. They offer the youtube.com
   tabs or nothing. The last one keeps youtube.com.
2. The Keep loaded tab is not discarded (check `chrome://discards`) and the message counts it as
   skipped.
3. The video is playing when you look at it.
