# Tagged: Open in, Home URL, lighter pages, paused extensions, clear site data (M4b-3)

Branch: `feat/tagged-m4b-3`
Files changed: see `git log` on the branch

## What to verify

The parts that need a real permission prompt, a real restored session or another extension, none
of which the automated tests can drive.

## Steps

Build (`pnpm --filter=@tag-manager/tagged build`), load `apps/tagged/.output/chrome-mv3`.

1. Sites: add `github.com` with Open in "A tab group" `code`. Click a github.com link from another
   site, and open one from another app. Both new tabs join `code`.
2. Close one of those, press Cmd+Shift+T. It stays where it reopens.
3. Quit Chrome with several matching tabs ungrouped and "Continue where you left off" on. Reopen.
   Nothing moves. Repeat with a closed window restored by Cmd+Shift+T.
4. Change the rule to "Its own window". A new matching tab goes to one window; the next joins it.
5. Set Home URL `/notifications`, pin a github.com tab, browse away, run `>back to home`.
6. Settings, Performance: turn on "Lighten open pages". Accept the prompt. In background tabs
   open a page with a looping animation, one that fades its content in, a muted looping video and
   a video call. Wait 5 minutes, run `>low power`: animations jump to their end, the faded-in
   content is visible, the muted video pauses, the call is untouched. Run `>low power` again:
   animations run and the video plays; no reload. Repeat, this time reloading the extension, then
   removing site access at chrome://extensions, while on: the pages return to normal by themselves.
7. Read the text under "Pause extensions I pick" (it warns that they stay off if Tagged is removed).
   Turn it on; Chrome warns about managing extensions. Pick one, run `>low power`: it is off at
   chrome://extensions, and the Tagged tab lists it with "Turn back on now". Press it: it is on and
   stays on. Turn one off again (`>low power` off and on), quit Chrome, reopen: it is on.
8. Settings, Developer: "Clear data" on a `http://localhost:PORT` environment. The origin and what
   goes are listed; cookies are not offered. Confirm. In DevTools that origin's local storage is
   empty, another port's is not, and you are still signed in.
9. Settings, Search: with lightening on, "Remove access" names it (and page indexing if on) before
   removing; both switches are then off.

10. Turn lighter pages on with `>low power` on a few sites you use that have spinners or looping
    effects. Nothing they show disappears. A loop that fades or moves content keeps running; a
    plain spinner stops.
11. Settings, Performance: with a tab flagged for memory on a "never shelve" site, "Shelve the
    untagged ones" leaves it open.

## Pass criteria

As described in each step. No tab moves except a newly opened matching one, and no extension stays
off after low power ends.
