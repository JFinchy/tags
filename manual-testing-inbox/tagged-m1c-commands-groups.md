# Tagged M1c commands, tab groups, previous-tab and Copy as Markdown

Branch: `feat/tagged-m1`
Files changed: `apps/tagged` (`chrome-api*`, `db.ts`, `stash/group.ts`, `commands/catalog.ts`, `markdown.ts`, `background/{commands,messages}.ts`, `ui/*`, `wxt.config.ts`), `tests/tagged-{smoke,m1-acceptance}.spec.ts`

## What to verify

Chrome extension commands (`previous-tab` shortcut, real `activeTab`-backed popover close on final `Escape`, toolbar popup `window.close`, OS clipboard writes, and live shared Chrome tab groups) require real browser interaction that Playwright cannot drive end-to-end.

## Steps

1. Run `export PATH=~/.local/share/mise/shims:$PATH DEBUG= && pnpm --filter @tag-manager/tagged build`, reload `apps/tagged/.output/chrome-mv3` in `chrome://extensions`, and open `chrome://extensions/shortcuts`.
2. Assign an unbound shortcut to **Jump to the previous tab** (`previous-tab`), plus shortcuts for **Open the Tagged palette** (`open-palette`) and **Stash current tab** (`stash-tab`).
3. **Previous-tab toggle (`previous-tab`):**
   - Open tabs A and B in Window 1 and tab C in Window 2. Focus A, then B, then press the `previous-tab` shortcut repeatedly: confirm A and B toggle cleanly.
   - Focus C in Window 2, then press `previous-tab`: confirm Window 1 focuses and activates B; press again: confirm Window 2 focuses and activates C.
   - Stop the extension service worker from `chrome://extensions` and press `previous-tab`: confirm it still toggles to B.
4. **`>` Command mode across all 3 surfaces:**
   - On a normal web page inside a Chrome tab group (`Auth work`, purple), open the injected popover (`open-palette`) and type `>`:
     - Confirm `Stash current group` (`Auth work · N tabs`, purple dot) and `Copy group as Markdown` appear.
     - Run `Copy as Markdown link` (both by keyboard and by clicking the row) and paste into an editor: confirm `[Title](url)` matches CommonMark escaping (including pages with backslashes) and `Esc` clears `>` text cleanly.
     - Run `Copy group as Markdown` and paste: confirm `- [Title](url)` bullet list includes all `http(s)` tabs in the group.
     - On a site serving `Permissions-Policy: clipboard-write=()` (if encountered), verify `Copy as Markdown link` still copies via fallback.
     - Run `Stash current group`: confirm bookmarks appear in **Other bookmarks > Tagged**, each page gets tag `#Auth-work` with purple colour, and tabs close.
   - Reopen the popover on another page, type `>Restore stashed group: Auth work`, press `Enter`: confirm the popover closes and Chrome recreates the `"Auth work"` purple tab group with the stashed pages.
   - Open the toolbar popup, run `>Previous tab` and `>Open Tagged tab`: confirm the popup closes and focus switches cleanly.
   - Verify `Esc` on the injected popover clears `>filter` text first, and on empty input closes and removes the overlay host (`#tagged-popover-host`).
5. **Stash window & shared-group safety:**
   - In a window containing 1 pinned tab, 1 shared tab group (`shared: true` if testing Chrome Tab Group Sharing), and normal tabs, run `>Stash this window`. Confirm pinned and shared-group tabs remain open while normal tabs are bookmarked first and closed.
6. **Copy as Markdown from Actions menu & Bulk bar:**
   - In `tagged.html`, press `Cmd/Ctrl+K` on one item and select **Copy as Markdown**: confirm single `[Title](url)` copied.
   - Select multiple copyable items with `Shift+↓`, press `Cmd/Ctrl+K`, and select **Copy N as Markdown** (or click **Copy as Markdown** in the bulk bar): confirm bullet list copied.

## Pass criteria

- `previous-tab` toggles reliably both within and across windows (and after service-worker restart).
- `>` commands execute from popover, popup, and `tagged.html`, close popup/popover on jump/restore/open actions, and update OS clipboard accurately for single, action-menu, bulk, and group Markdown copy.
- `Stash current group` tags pages `#<group-title>` with matching Chrome tab-group colour, `Restore stashed group` recreates the exact title/colour/tabs, `Stash this window` preserves pinned and shared-group tabs, and final `Esc` closes the real-gesture popover cleanly.
