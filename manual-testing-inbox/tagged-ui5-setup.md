# UI-5: First-time setup (`tags-6wob`)

Branch: `feat/ui-wave1-b`
Files changed: `apps/tagged/src/ui/next/settings/page/{SetupScreen,Bookmarks,TidyScreen,FolderTags,ImportPart}.tsx`, `kept.ts`

Turn the new interface on (`ui.next`) first, then open the full page: **Settings**, **Run setup again**. Tests use made-up tabs and bookmarks; this needs your real ones, and your keyboard shortcut.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Ways in: First-time setup**, **What to try: First-time setup**.

## Checks
- [ ] Step 1 (**Ways in: First-time setup**): the counts match your browser.
- [ ] Step 2: tick a folder, reload the page: the tick is still there. **Next** makes it searchable.
- [ ] Step 2: **Turn folder names into tags**, untick one folder, rename another's tag, add them, press **Stop** partway, then **Go on**. **Undo folder tags** takes them back, also from **Settings**, **Search**.
- [ ] Step 3: **Suggest tab groups** says your tabs were saved, then shows groups. Make them, press **Next**, then **Back**: **Undo these groups** works.
- [ ] Step 4: import a small export, then undo it.
- [ ] Step 5: **Open Chrome's shortcut settings** opens them. Set a shortcut, come back, press it: it says **It works.**
- [ ] Step 6 (**What to try: First-time setup**): each color changes the page at once. The three switches are off if you never turned them on.
- [ ] **Finish later** on step 3: Settings shows **Finish setup, Step 3 of 6**, and goes back there.
- [ ] Do it once with your real number of bookmarks: no step feels stuck.

## Pass criteria

Someone new gets through in about two minutes, and pressing only **Next** changes nothing.
