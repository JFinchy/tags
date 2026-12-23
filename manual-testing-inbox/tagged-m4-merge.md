# Tagged M4: merged behaviour (M3-3 + M4-3a + M4-3b)

Branch: `feat/tagged-m4`
Files changed: see `git log` on the branch

## What to verify

Where the three branches meet: private windows, learned rules in Tidy, and host access shared by
dev profiles and local AI. Chrome's permission prompts and Incognito cannot be driven by tests.

## Steps

1. Allow Tagged in Incognito. In a private window open two tabs, one opened from the other, and put
   them in a named group. From the toolbar popup try `>` "Stash with opened tabs" and "Group with
   opened tabs", and the tag editor's suggestions and summary.
2. Move two pages of one site into a group "Reading" (two separate moves), accept the offered rule,
   then run Tidy on tabs of that site.
3. Connect Local AI on `http://localhost:11434/v1`. In Settings > Developer turn profile access on,
   then off.
4. Turn Meaning search's "Index the text of every stashed page" on, then off, with Settings open.
5. "Check links" with a saved page that answers 404 to HEAD but 200 in the browser.

## Pass criteria

1. Each is refused or empty, and nothing from the private window appears in Tagged.
2. Tidy's preview has a "Reading" group.
3. The message says localhost stays allowed, and Local AI still lists models.
4. If Chrome took localhost away, Local AI and each localhost profile show Reconnect without a
   reload, and Reconnect works.
5. The page is not listed as dead.
