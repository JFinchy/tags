# Review notes of December 28 (version 2)

Branch: `feat/review-notes`
Files changed: see `git log` on the branch

## What to verify

The list starts with the page you are on, splits Open now from Saved, and a workspace shows only its own pages and tags. Closing, the small window, old pages and old bookmarks act on real tabs and real bookmarks, which only your own profile has.

## Steps

1. On any website press the Tagged key. The page you are on is first and highlighted. Press left and right: the list below swaps between Open now and Saved. Type a word: both are searched.
2. Press down, then ⌥Enter on two tabs. In a narrow window too, the bar under the list is one line, with a red Close. Press ⌥X, then ⌘Z.
3. Tick two tabs and press Escape: the ticks go, Tagged stays open. Press Escape again: it closes.
4. Tick three saved pages and press Enter: all three open.
5. With the cursor in the search box press ⌥⇧1. Switch. A colored bar says which workspace you are in; other tags are behind "other tags". Press Show everything, then Leave.
6. On an open tab press ⇧Space: the page opens in a small window. Open Tagged again: that window is not in the list.
7. In a saved page's menu (three dots) choose Archive. It leaves Saved, and a search finds it. Open it: it is back in Saved after you close it.
8. Full page, Settings, "Not opened for half a year": Keep, Archive and Remove one page each, and undo each from the message.
9. Full page, Settings, "Tidy your bookmarks": check that a few dates look right. Delete one you can spare, look in Chrome's bookmark manager, then undo. It is back in the same folder and place.
10. Press Command+K on a page, then a letter from the menu (for example P). It does that at once. Command+K and X closes the tab; undo it.
11. Make a new workspace named Travel and save it without touching the emoji. It has the emoji you saw in the form.
12. Open Tags, then New tag, and press Escape: you are back at your tags, and Tagged stays open. Do it again with the left arrow. Open a tag to edit it and press the left arrow in its name: only the cursor moves.
13. Quit Ollama and open it without `OLLAMA_ORIGINS`, then press Connect in Settings, AI: it says that Ollama refused Tagged, not "Connected".

## Pass criteria

Nothing closes, leaves a list or is deleted unless you asked for it, and each Undo brings back exactly what went. No bookmark you use every week is listed in step 9.
