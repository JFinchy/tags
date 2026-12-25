# Tagged UI-0: new saved fields

Branch: `feat/ui0-fields`
Files changed: see `git log` on the branch (`domain/db.ts`, `domain/data/`, `domain/settings/portable.ts`)

## What to verify

The database moves to version 19 and the export holds more. Only a real profile with real data shows
that the upgrade loses nothing. There is no new screen, so there is nothing to compare on the
prototype beyond its "Back up, import and reset" screen, which this ticket feeds.

Back up first: in the build you use now, Settings, Data, Export. Do not go back to an older build on
the same profile afterwards without that file.

## Steps

1. In the build you use now, note how many tags, saved pages, workspaces, reading items and developer
   addresses you have. Give one site rule "Open in: own window", a home address and "beside this tab".
2. Build (`pnpm --filter @tag-manager/tagged build`), reload the same unpacked extension.
3. Open the full page. Compare the counts, and open a few tags, a workspace and Reading.
4. Developer: with three addresses (local, staging, prod), switch between them from `!`.
5. Settings, Data: Export. Load the build in a second, empty Chrome profile and import the file with
   "Import settings" ticked.
6. Check the site rule's three fields, the developer addresses, query presets, and the Developer, Duplicates,
   Groups and Performance settings.
7. Import your export from step 0 (the old build's) into another empty profile.

## Pass criteria

- Step 3 and 4: nothing missing, switching keeps path and query.
- Step 6: everything matches, except that Shelf stays off, test users are absent, and a duplicate
  action "jump" or "close old" or memory action "shelve untagged" is not switched on, globally or
  on a site rule. The import message names each of these.
- Step 7: imports with nothing rejected.
- Turn Shelf on, set untagged tabs to 3 days, then import a file that has 12 hours: the time stays
  3 days and the message says so.
