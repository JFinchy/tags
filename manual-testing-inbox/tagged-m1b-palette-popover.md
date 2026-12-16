# Tagged M1b palette, popup and popover

Branch: `feat/tagged-m1`
Files changed: shared palette under `apps/tagged/src/ui`, three extension mounts, background popover/capability handling, Tagged e2e tests

## What to verify

The full tab, toolbar popup and injected popover share the real IndexedDB-backed palette. Browser-level commands and `activeTab` cannot be granted by Playwright, so a human must verify actual shortcut injection, focus, fallback and restart behavior in Chrome.

## Steps

1. Run `export PATH=~/.local/share/mise/shims:$PATH DEBUG= && pnpm --filter @tag-manager/tagged build`, open `chrome://extensions`, enable Developer mode, and load `apps/tagged/.output/chrome-mv3` as an unpacked extension.
2. Open `chrome://extensions/shortcuts`. Assign an available key that does not collide with in-palette shortcuts to Tagged's **Open the Tagged palette** command (for example `Alt+Shift+P` or `Ctrl+Shift+K`; do **not** bind `Ctrl+K`, which opens the in-palette Actions menu), and assign a separate available key to **Tag current tab**.
3. Open `tagged.html` (via the extension or a tab), confirm open tabs appear before saved pages without staying stuck on `"Searching open tabs and saved pages…"`, and confirm favicons render on HTTP/HTTPS tabs.
4. On a normal HTTP/HTTPS page, invoke **Open the Tagged palette** with the assigned shortcut. Confirm the injected overlay covers the full viewport cleanly (even on sites with aggressive page CSS) and the input is focused immediately:
   - Type words with spaces (`react hooks`), `repo:`, and `is:foo`: confirm `Space` leaves plain/malformed words as text rather than creating chips.
   - Type `#<prefix>` and press `Space` (commits raw `#<prefix>` without auto-completing) vs `Tab` (completes the first valid tag or `is:` scope suggestion while keeping negation and focus inside the input, even on empty/plain/`#`/`-#`/`>` inputs).
   - Click a committed chip's label to flip `+` / `−`, and click `×` to remove it.
   - Type `hello` with 0 selected rows and press `Cmd/Ctrl+Backspace`: confirm ordinary word deletion works and no tab is stashed/closed.
   - Press `Shift+ArrowDown` twice to extend selection across `[0, 1, 2]`, then press `Cmd/Ctrl+Backspace` to stash only open tabs (never archived rows).
   - Open `Cmd/Ctrl+K` Actions on a tab/saved row (confirm printable keys cannot type behind the menu, and `Cmd/Ctrl+K` does nothing on workspace rows) and try `Copy URL`.
   - Open `Cmd/Ctrl+E` **Add tags**, filter suggestions with arrows + `Enter`, and confirm focus returns to the search input on submit and `Escape`.
   - Confirm `Enter` on `#tag` or `-#tag` jumps/opens the highlighted row and never creates/adds a tag.
   - Invoke the shortcut repeatedly and confirm only one palette appears.
5. Click Tagged's toolbar button. Confirm the popup input is focused, returns the same current results, opens a result, and closes on the final `Escape`.
6. Invoke **Tag current tab** on a normal page. Confirm the injected palette opens directly into **Add tags** for that tab, allows filtering existing tags or creating a brand-new tag, and restores search or closes cleanly.
7. Invoke **Open the Tagged palette** on `chrome://extensions` and on a Chrome Web Store page (`https://chromewebstore.google.com/...`). Confirm no iframe is injected and the toolbar popup opens as the fallback.
8. On a normal page, open the popover, stop the extension service worker from `chrome://extensions`, then invoke the shortcut again. Confirm the replacement is focused, there is no duplicate host, old iframe/token access is rejected, and `Escape` removes the current popover.
9. Verify both `tagged` (dark) and `tagged-light` themes render tag chip colors (`.tg-*`) clearly in `tagged.html`, `popup.html`, and `popover.html`.

## Pass criteria

- All three surfaces render results cleanly without looping, show open tabs with favicons first and saved pages separately, and never treat an archived page as an open tab ID.
- Keyboard focus, `Tab`/`Space` chip commits, chip `+`/`−` flipping, multi-step `Shift+↑/↓`, `Cmd/Ctrl+Backspace` selection guard, `Cmd/Ctrl+E` **Add tags** suggestions/focus restoration, and `Escape` progression match the spec.
- Normal-page shortcuts inject exactly one isolated closed-shadow-DOM/iframe palette with a focused input. Popup and unsupported-page (including Chrome Web Store) fallback work without host permissions or content scripts.
- Reinjection/navigation/close/restart replaces and revokes the per-tab capability cleanly; a bare or wrong-token `popover.html` iframe cannot use the runtime API.
- Stash/tag actions affect only the intended current results, and no bookmark is lost or archived row closed during bulk stash.
