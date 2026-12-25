# Tagged UI-0: opening times and opener page

Branch: `feat/ui0-openings`
Files changed: `apps/tagged/src/domain/openings/store.ts`, `apps/tagged/src/domain/openings/store.test.ts`, `apps/tagged/src/domain/db.ts`, `apps/tagged/src/domain/data/reset.ts`, `apps/tagged/src/domain/sites/private-stores.ts`, `apps/tagged/entrypoints/background.ts`

## What to verify

Database v21 adds an `openings` table storing up to 20 opening times (and the opener URL/key when
known and non-private) per page. Prototype reference: "Why is this open" in
`docs/reset/mockups/2026-12-ui-v2.html`.

## Steps

1. With "Count pages I find again" enabled in Settings → Search, open a page from a link in
   another non-private tab.
2. Turn "Count pages I find again" off and open another page; verify no opening row is written.
3. Open a private site or a page in an incognito window; verify nothing is recorded.
4. Add a site to private sites after visiting it; verify its row and any opener references to it
   are purged.
5. Reset Tagged in Settings → Data; verify `openings` is empty.

## Pass criteria

- Step 1: opening time and opener URL/key are stored (max 20 per page).
- Steps 2–3: nothing recorded when disabled, private, or incognito.
- Steps 4–5: private purge and reset clear the expected rows cleanly.
