# Tagged M2-2b Data: adopt bookmarks, export/import/reset, #tags in titles, folder repair

Branch: `feat/tagged-m2-2`
Files changed: see `git log` on the branch (`apps/tagged/src/domain/bookmarks/`, `apps/tagged/src/domain/data/`, `DataCard.tsx`, `tests/tagged-m2-data.spec.ts`).

## What to verify

These features act on your REAL bookmarks, so the automated tests (a fake browser, plus a throwaway Chrome profile) are not enough. A human must confirm, in a real profile, that adopting never moves or renames anything, that export, reset and import round-trip, that `#tags` titles follow edits in the bookmark manager, and that deleting the Tagged folder is repaired.

## Steps

1. **Back up first.** Chrome > Bookmark manager (Cmd+Opt+B) > the three-dot menu > Export bookmarks. Save the HTML file somewhere safe.
2. **Adopt a folder, confirm nothing moved.** Open Tagged (toolbar icon, or `chrome-extension://<id>/tagged.html#settings`). In Settings > Data > "Include bookmarks in search", tick one folder with nested folders and some duplicates, press "Update search". Watch "Indexed N of M". Then:
   - Search for a word from one of those bookmarks in the Find tab: it appears.
   - Open the bookmark manager: every folder, title and order is as before (compare with your backup's folder list). Tagged never moved, renamed or deleted one.
   - Tag one adopted result in Tagged. The bookmark manager shows no change to that bookmark.
   - Untick the folder, press "Update search": untagged results vanish, the one you tagged stays.
3. **Export, reset, import.** Note a few tags, one note and the "this week" retrieval count (Settings > Search). Press Export: a file `tagged-export-YYYY-MM-DD.json` downloads. Type `reset` in the box and press "Reset Tagged data": your tags and counts are gone, and your bookmarks (including the Tagged folder) are untouched. Import the file (leave "Also import settings" off): tags, notes and the count are back. Import it a second time: nothing changes.
4. **#tags in titles.** In Settings > Tags turn on "Show tags in bookmark titles". Open Other bookmarks > Tagged in the bookmark manager: tagged pages now read `Title #tag1 #tag2`. Edit one title there, removing `#tag2` and adding `#fresh`, then look at that page in Tagged: the tags are now `tag1` and `fresh` (the tag `tag2` still exists in the tag list). Now delete every `#tag` from that title: the page keeps its tags (removing all of them never untags; use Tagged for that). Stash a tab whose page title ends in a hashtag (for example `Cool video #shorts`), tag it `mine`: the bookmark reads `Cool video #shorts #mine`, and `shorts` is not a tag. A bookmark outside Tagged is never renamed. Turn the setting off: titles go back to exactly what they were (`Cool video #shorts`).
5. **Delete the Tagged folder.** In the bookmark manager delete Other bookmarks > Tagged. Within a few seconds it reappears with the pages you had stashed, and the Tagged tab shows "Tagged folder was deleted. Recreated it with N pages." once (Dismiss hides it for good). Then delete only the Shelf subfolder: it returns empty and the pages that were on the Shelf are not restored.

## Pass criteria

- Nothing outside the Tagged folder changes at any step (compare titles, order and folders with the backup).
- Export, reset and import return tags, notes, retrieval count and search results to what they were; a second import changes nothing.
- Titles with `#tags` follow tag changes and bookmark-manager edits, and plain titles return when the setting is off.
- A deleted Tagged folder comes back with its stashed pages and one notice.
