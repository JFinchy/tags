# Tagged scaffold and stash (close journal)

Branch: `feat/tagged-m0b`
Files changed: `apps/tagged/` (new), `biome.json`, `turbo.json`, `vitest.config.ts`, `.github/workflows/ci.yml`

## What to verify

The Tagged extension loads, and the `stash-tab` command bookmarks the current
tab into *Other bookmarks > Tagged* and only then closes it. The unit tests use
an in-memory fake of the Chrome APIs; only a human in real Chrome can confirm
the real `bookmarks`, `tabs` and `commands` behave as the fake assumes, and the
manifest install warnings are as expected.

## Steps

1. `export PATH=~/.local/share/mise/shims:$PATH DEBUG=` then `pnpm --filter @tag-manager/tagged build`.
2. In Chrome open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and pick `apps/tagged/.output/chrome-mv3`. The extension is named "Tagged". Its detail page's permissions list shows only bookmarks and tabs access ("Read and change your bookmarks", "Read your browsing history"), with no "all websites" access.
3. Open `chrome://extensions/shortcuts`, find Tagged, and bind "Stash current tab" to a free key (for example Alt+Shift+S). The other three commands (palette, previous tab, tag tab) show "Not set".
4. Open `https://example.com/` in a normal tab and note the title ("Example Domain"). Open the bookmark manager (`chrome://bookmarks`) in another window and keep it visible.
5. Focus the example.com tab and press the stash shortcut. The bookmark "Example Domain" appears under Other bookmarks > Tagged and the tab closes.
6. Stash `https://example.com/` once more in a fresh tab: the tab closes and the Tagged folder still has ONE "Example Domain" bookmark.
7. On `chrome://extensions`, press the stash shortcut. The tab stays open and nothing is added.
8. In the bookmark manager delete the whole Tagged folder, then stash a tab again. A new Tagged folder is created holding the new bookmark.
9. Open the service worker console (`chrome://extensions` > Tagged > "service worker"). Stash a tab and confirm a line `[tagged] Stashed 1` is logged.
10. Open the extension tab and popup: `chrome-extension://<id>/tagged.html` shows the "Tagged" heading in the dark green theme, and the toolbar icon opens a popup with the same heading.

## Pass criteria

Steps 5 to 9 behave exactly as described: the bookmark exists before the tab
closes (you never lose a page), no duplicate bookmark for a repeated URL, and
non-web pages are never closed. Step 2 shows no all-sites access.
