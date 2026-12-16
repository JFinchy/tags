# No Twins port-aware matching and canonical rule hosts

Branch: `feat/tagged-m0b`
Files changed: `packages/url/src/url-matching.ts`, `apps/no-twins/services/find-duplicate.ts`, `apps/no-twins/entrypoints/background.ts`

## What to verify

Duplicate detection now treats the port as part of the page, and site rules can
include a port. Rule hosts are matched case-insensitively and in Unicode form.
The unit and e2e tests don't use two real local servers or the options page, so
a human should confirm the real behaviour.

## Steps

1. `pnpm --filter @tag-manager/no-twins build`, then load `apps/no-twins/.output/chrome-mv3` as an unpacked extension in Chrome (chrome://extensions, Developer mode).
2. In two terminals: `mkdir -p /tmp/a /tmp/b && cd /tmp/a && python3 -m http.server 3000` and `cd /tmp/b && python3 -m http.server 3001`.
3. Open `http://localhost:3000/` in one tab, then `http://localhost:3001/` in a new tab. Both tabs must stay open.
4. Open `http://localhost:3000/` again in a new tab. The new tab must close and focus must go to the first 3000 tab.
5. Open the extension options page. Add a rule with pattern `localhost:3000` that allows duplicates (prevent duplicates off). Open `http://localhost:3000/` twice more: the extra tabs must stay open. Open `http://localhost:3001/` a second time: it must still close as a duplicate (the rule is port-specific).
6. Delete that rule. Add a rule with pattern `LocalHost` that allows duplicates. Open `http://localhost:3001/` a second time: it must stay open (a mixed-case pattern now matches, on any port).
7. With the `localhost:3000` rule deleted, open `http://localhost:3000/` and click the No Twins toolbar icon. The site label must read `localhost:3000`. Turn "Prevent" off in the popup, then open the options page: a rule `localhost:3000` must be listed (not `localhost`). Open `http://localhost:3001/` and click the icon: the label reads `localhost:3001` and Prevent is still on.
8. In the options page add the pattern `https://example.com`. The stored rule must read `example.com`.
9. Open `https://example.com/` and then `https://example.com:443/`: the second must close as a duplicate.

## Pass criteria

Steps 3 to 9 behave exactly as described. Nothing is closed that has a different port, and the mixed-case rule takes effect.
