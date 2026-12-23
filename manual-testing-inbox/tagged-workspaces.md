# Tagged workspaces (M4-1)

Branch: `feat/tagged-m4-1`
Files changed: see `git log` on the branch.

## What to verify

Workspaces are saved tag queries opened as Chrome tab groups. Automated tests cannot judge real
group rendering, restart behaviour, shared groups or Chrome's saved-groups bar.

## Steps

1. Build and load Tagged. Tag three pages `#demo`, one of them also `#old`.
2. Open the Tagged tab, Workspaces: New workspace `demo`, include `demo`, exclude `old`. The preview
   shows "bumped because #old". Save, then "Open as group".
3. Open it again (also from the palette with `@demo`): it jumps, with no duplicate tabs.
4. Rename the group in the tab strip: the Workspaces view offers "Rename workspace" / "Unlink".
5. Quit and restart Chrome with the group restored: the card shows "open" again (same title and
   colour, one such group). Note whether it stays unlinked because Chrome restored groups late.
   Make your own group named `demo`: it is never linked until you press "Link to workspace".
6. With a shared tab group titled `demo` (needs a second account): opening makes a separate group and
   the shared one is unchanged.
7. In a normal group, run `>` "Save group as workspace"; run `>` "Group tabs by workspace" and Undo it.
8. Open a workspace of more than 20 pages: it asks first, and the unfocused tabs are unloaded.
9. With a workspace open as a group, quit Chrome completely and start it again. Wait 3 minutes,
   then open the Tagged tab, Workspaces: the workspace's group is recognised (the card shows
   "open", and opening it jumps to the group instead of making another).

## Pass criteria

Groups carry the workspace name and colour, nothing is duplicated or closed, shared groups are
untouched, and renames are offered rather than applied silently.
