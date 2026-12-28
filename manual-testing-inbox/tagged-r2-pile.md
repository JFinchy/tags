# Paste a pile of links (`tags-teus`)

Branch: `feat/r2-later`
Files changed: `domain/pile/`, `background/messages.pile.ts`, `ui/next/pile/`, `ui/next/tabs/`

## What to verify

Real messages and emails are messier than test text, and only real Chrome shows whether many tabs open calmly and unloaded.

## What to compare against
- Prototype: open `docs/reset/mockups/2026-12-ui-v2.html` in Chrome → **Tabs: Paste a pile of links** and **What to try: Paste a pile of links**.

## Steps
- [ ] Copy a whole email with several links. In the dialog, paste it into the search box. The screen looks like **Tabs: Paste a pile of links**, each link is there once, and the ones you have say so.
- [ ] Paste one link into the search box: it is searched for, and no screen opens.
- [ ] Type two tags and press **Make a workspace**. The message is like in **What to try: Paste a pile of links**. Look at Workspaces, then press **Undo**: pages, tags and workspace are gone.
- [ ] Paste again and press **Open them**: the pages open in the background, unloaded. **Undo** closes them and nothing else.
- [ ] Paste more than 50 links and press **Open them**: 50 open, the others stay in the box.
- [ ] Press **Copy a clean list** and paste it somewhere: one address on each line.
- [ ] Include a link to one of your private sites: it is only counted.
- [ ] Do the first step in the full page.

## Pass criteria

No link is lost or doubled, a private one is never shown, and one Undo takes back everything.
