# Tagged M5-1 Importers: OneTab, Toby, Session Buddy, Tabox

Branch: `feat/tagged-m5-1`
Files changed: see `git log` on the branch (`apps/tagged/src/domain/import/`, `ui/ImportersCard.tsx`)

## What to verify

The automated tests use invented files. Only a real export from each extension shows that the
shapes are read correctly, above all OneTab and Toby, which publish no specification.

## Steps

1. In a browser profile that has the other extensions with real data (do not use your only copy),
   export from each: OneTab "Export / Import URLs" (copy the text), Toby "Export Data" as JSON,
   Session Buddy export as JSON (also try CSV and an indented text format), Tabox "Export".
2. In Tagged: Settings, Data, "Import from another extension". Paste or choose the file.
3. Click "Preview". Check the format named, the counts, the tag names and the skipped lines.
4. Click "Import". For a large file, click "Stop" partway, reload the page, and import the same
   file again (one Undo then covers both runs).
5. Import the same file a second time.
6. Edit one imported page (add a tag or note), then click "Undo this import".
7. Reach "Choose a file" with the Tab key only and open it with Enter.

## Pass criteria

- OneTab: every line becomes a page with its title; groups are tagged `onetab/group-N`.
- Toby: each collection is a tag, custom card titles are used, descriptions are notes. Note which
  JSON shape the file had (`lists` or `groups` at the top).
- Session Buddy and Tabox: collections, folders and groups become `parent/child` tags.
- The second import says there is nothing new.
- Undo removes the imported pages and bookmarks but keeps the edited one, and says how many were
  kept because they were changed or merged. Pages saved before the import lose the import's tags only if they did
  not change since.
- A collection, list or folder that could not be read is counted under "Skipped" in the preview.
- The file chooser has a visible focus ring.
- After Preview, Import, Resume, Stop and Undo, focus is on the result (the next Tab continues from
  there, and a screen reader reads it), never back at the top of the page.
