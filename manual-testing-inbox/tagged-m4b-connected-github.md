# Tagged M4b-1 Connected GitHub (read-only)

Branch: `feat/tagged-m4b-1`
Files changed: `apps/tagged/src/domain/github/`, `src/ui/GitHubCard.tsx`, `src/background/messages.github.ts`

## What to verify

Tagged reads pull request state from GitHub with your own token. The automated tests use a fake
GitHub, so the query, the permission prompt and what a fine-grained token may actually read have
never met the real service.

## Steps

1. Build and load `apps/tagged` unpacked. Settings > Developer > Connect GitHub.
2. Follow "Create a fine-grained token". Check the form is pre-filled with read-only Pull requests,
   Issues, Commit statuses and Deployments. Pick one private repo.
3. Paste it and press Connect. Chrome asks for `api.github.com` only.
4. Open an open PR with a failing GitHub Actions check, a draft PR, a merged PR and a PR whose head
   has a preview deployment. Open the palette on them, then type a letter.
5. Open a PR from a repo the token was not given.
6. `>review PR` and `>preview` on the PR with the deployment.
7. With Shelf on, `>merged` opens a list of the tabs of merged or closed PRs. Check that a
   `/files` tab and one used in the last 10 minutes start unticked with the reason. Press
   "Shelve", then Undo from the Shelf.
8. Ask someone to request your review, wait for a refresh (up to 30 min, or Disconnect and
   Connect), then `>review`.
9. Go offline for an hour, then open the palette.
10. In `chrome://extensions`, remove site access to `api.github.com`, wait for a refresh, then
    press Reconnect in Settings. No new token should be needed.
11. Disconnect. In `chrome://extensions`, check `api.github.com` is gone from site access.

## Pass criteria

- Chips read `open · checks failing`, `open · checks pending`, `draft`, `merged 2d ago`. No chip
  ever says checks passed; an open PR without a failing or pending result shows "Checks: open on
  GitHub" under it. GitHub says fine-grained tokens cannot call the Checks API: note whether a
  failing Actions check shows at all. If the state reads "no access", note which permission GitHub
  wants (commits may need Contents: read).
- The private repo without access reads "no access or removed".
- Nothing closes until you pick the shelve command.
- Offline, every state starts with "was" or says when it was checked.
- After Disconnect, chips show no state.
