Branch: feat/ui3-tags-workspaces

# Manual testing: Tagged UI-3 Tags & Workspaces

Tickets: `tags-7yto` (`tags-p7xl`, `tags-8jfy`, `tags-54nb`, `tags-4f94`, `tags-yft3`).
Compare against prototype screens in `docs/reset/mockups/2026-12-ui-v2.html`:
- **Tags: Tags and their pages**
- **Tags: Tags inside tags**
- **Tags: Emoji**
- **Tags: Suggested tags**
- **Workspaces: Tags in, tags left out**
- **Workspaces: Switch to one, put the rest away**
- **Workspaces: @ to jump to one**

## Tags view (`tags-p7xl`)
- [ ] Open **Tags** over a page (`⌥T`) and on the full page (`⌥E`): tag list, counts, open/suspended/saved badges, search, and **Not tagged yet** match the prototype feel.
- [ ] Nested tag (e.g. `work/auth`): expand/collapse section, **Close all sections** / **Open all sections**, and **only this tag** hides child-only pages.
- [ ] Drag one untagged page and a multi-selected group of pages onto a tag section.
- [ ] **Rename / move tag** into an existing tag shows merge preview counts before applying; **Undo** reverses it.
- [ ] **Delete tag** on a parent tag: verify **Only this tag** vs **This tag and everything under it** previews match reality.
- [ ] Large tag (1,000 pages): shows 50 rows initially and **Show more** loads the next slice smoothly.

## Emoji (`tags-54nb`)
- [ ] Open **New tag** / **Edit tag**: suggested emoji match the tag name.
- [ ] Paste a multi-codepoint emoji (e.g. `👨‍💻` or a flag) and save; it renders crisply in Tags and Workspaces.
- [ ] Click **No emoji**, rename the tag (including a `/` nested tag), save, and confirm no emoji reappears.

## Suggested tags (`tags-8jfy`)
- [ ] Click **Suggest tags**: suggestions list reasons and never touch private sites.
- [ ] Click **Not this** on one item; reload and confirm it stays dismissed.
- [ ] Click **Add** and **Add them all**; verify tags are added only on click.

## Workspaces (`tags-4f94`)
- [ ] Inline **Add tag…** / **Leave out…** suggestions work; putting the same tag in both shows **Leave out wins over include**.
- [ ] Non-existent exclude tag shows **No tag named … so it leaves nothing out**.
- [ ] Empty (0-tag) workspace shows the prompt; 1-tag workspace does not repeat the tag on every row.
- [ ] **Open as group** on >20 pages asks for confirmation before opening.
- [ ] Rename a linked Chrome tab group and verify the **Rename workspace** / **Unlink** banner works.
- [ ] Delete a workspace, confirm tabs/groups remain open, and click **Undo delete**.

## Switching workspaces (`tags-yft3`)
- [ ] First **Switch** shows the unsaved-form-text warning before moving or closing tabs.
- [ ] Confirm switch: matching tabs from another window move in, saved pages open, other tabs are safely saved and closed, and pinned/audible/private/shared tabs stay put.
- [ ] Active workspace mood pill (emoji + name) and subtle top-bar tint appear; **×** leaves the workspace.
- [ ] Try `⌥⇧1` shortcut and `@` in Tabs search to switch workspaces.
- [ ] Press `⌘Z` / `Ctrl+Z` (or History) to undo the switch and verify tabs reopen.
