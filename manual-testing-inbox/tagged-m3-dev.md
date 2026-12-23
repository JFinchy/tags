# Tagged M3-1 Environments, query presets, #dev, auth profiles and compare

Branch: `feat/tagged-m3-1` (worktree `tags-m3-1`)
Files changed: see `git log feat/tagged-m3-1`; main areas `apps/tagged/src/domain/dev/`, `apps/tagged/src/ui/DeveloperCard.tsx`, `apps/tagged/src/background/messages.ts`

## What to verify

The palette `!` mode switches a tab between environments, toggles query presets and applies storage/cookie profiles; `#dev` lists dev pages. The automated tests run in bundled Chromium, so the real permission prompt, window tiling on your screen, split view (Chrome 155+) and cookies on your own dev app need a person.

## Steps

1. `pnpm --filter @tag-manager/tagged build`, load `apps/tagged/.output/chrome-mv3` in Chrome. The install warnings must be unchanged.
2. Settings > Developer: add environments `local` (`http://localhost:3000`) and `staging` (any real origin), a preset titled `debug` with query `debug=1`, and a profile named `admin`, pattern `http://localhost/*`, localStorage `{"e2e":"yes"}`, cookies `{"e2e_cookie":"v1"}`. Use Edit on each of the three rows, change something and save; the profile's values show as "saved" until you press Reveal.
3. On a localhost page with a path and query, open the palette, type `!staging`, press Enter. The origin changes; path, query and hash stay. Back returns.
4. Run `!debug` twice: the parameter is added, then removed.
5. Type `!staging` and press Cmd/Ctrl+Enter. The two environments appear side by side (split view on Chrome 155+, else two half-width windows). Try it from a maximised window and on a second monitor.
6. Before granting access, run `!admin`: it refuses and names Settings > Developer. Turn on "Profile access for localhost", accept Chrome's prompt, run `!admin` again. DevTools > Application shows the localStorage key and the cookie (session, path `/`, Lax, HttpOnly).
7. Type `#dev ` in the palette: open and saved pages on the environment origins are listed, plus anything tagged `dev`.
8. Turn profile access off; `!admin` refuses again.
9. Only a person can check the permission prompt itself: turn access on and press Deny (the toggle stays off and `!admin` refuses), then allow it, then remove the access from `chrome://extensions` > Details and reload Settings (the toggle shows off).
10. Open the in-page palette on a localhost page: no profiles are listed. The toolbar popup lists and applies them.
11. Set the profile's Port to another port; `!admin` says it does not cover the page.
12. Allow the extension in Incognito, then try `!staging` and Cmd/Ctrl+Enter on a private localhost tab: both refuse, and no normal window opens.

## Pass criteria

Each step behaves as described, with no permission prompt other than the one in step 6.

## https hosts (added in M3-3)

13. Add a profile with pattern `https://<your staging host>/*`. Chrome asks for that one host only (and cookies, if the profile has any). Allow it, open the site and run `!name`: the values are set, the cookie is Secure.
14. Remove the site access in `chrome://extensions` > Details (or turn Meaning search's all-sites access on and off again): the profile row shows Reconnect, `!name` refuses, and Reconnect asks for that host only.
15. Deny the prompt on save: the profile is saved, shows Reconnect and refuses to run.
16. Delete the profile: the host disappears from the extension's site access.
